import * as THREE from 'three';
import { ROOM, DOOR, AIRLOCK } from './room.js';
import { HALL } from './hallway.js';
import { POD } from './annex.js';
import { ORBIT, DECK, ZONES } from './starship.js';
import { PAD, LANDMARK_EXCLUSIONS, groundHeight } from './outside.js';
import { VAULT, LIFT } from './vault.js';
import { CRYSTAL_HZ } from './codex.js';
import { CALIBRATION_ROUNDS } from './toys.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function yawPitchTo(fromPos, toPos) {
  const dx = toPos.x - fromPos.x;
  const dy = toPos.y - fromPos.y;
  const dz = toPos.z - fromPos.z;
  const horiz = Math.hypot(dx, dz) || 1e-6;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.max(-1.42, Math.min(1.42, Math.atan2(dy, horiz)));
  return { yaw, pitch };
}

function getItemPos(item, out) {
  if (typeof item.pos === 'function') return out.copy(item.pos());
  return out.copy(item.pos);
}

// Create optional live on-screen speedrun HUD when running visibly in the browser.
function createOverlay() {
  const existing = document.getElementById('speedrunHud');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.id = 'speedrunHud';
  Object.assign(el.style, {
    position: 'fixed',
    right: '14px',
    bottom: '56px',
    width: '340px',
    maxHeight: '62vh',
    overflowY: 'auto',
    padding: '12px 14px',
    borderRadius: '10px',
    background: 'rgba(16, 13, 26, 0.88)',
    border: '1px solid rgba(127, 227, 200, 0.45)',
    color: '#ece7f2',
    font: '12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace',
    zIndex: '9999',
    boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
    pointerEvents: 'auto',
  });
  el.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-weight:700;color:#8ef4ff">
    <span>SOLISTATION SPEEDRUN</span><span id="srSummary">RUNNING…</span>
  </div><div id="srList"></div>`;
  document.body.appendChild(el);
  return {
    el,
    summary: el.querySelector('#srSummary'),
    list: el.querySelector('#srList'),
    add(check) {
      const row = document.createElement('div');
      row.style.color = check.ok ? '#8ef4c8' : '#ff8a9e';
      row.style.marginBottom = '2px';
      row.textContent = `${check.ok ? '✓' : '✗'} ${check.name}${check.detail ? ` — ${check.detail}` : ''}`;
      this.list.appendChild(row);
      this.el.scrollTop = this.el.scrollHeight;
    },
    finish(passed, failed, ms) {
      this.summary.textContent = `${passed}/${passed + failed} PASS (${(ms / 1000).toFixed(1)}s)`;
      this.summary.style.color = failed ? '#ff8a9e' : '#8ef4c8';
    },
  };
}

/**
 * Full-world automated speedrun verifier.
 * Walks through every connected room/corridor/stairwell using real Controls collision,
 * tests every travel mode (transit pads, rover, shuttle flight + docking, fast travel,
 * outside view), and aims at & triggers every interactable in the game.
 */
// Returns a function giving a stand-in for `mesh` that raycasts only against the
// triangles whose world bounds touch `box` (null when none do). The stand-in shares
// the mesh's vertices, material and matrix. Meshes with their own raycast
// (instanced, skinned) or morph targets are returned as they are.
function createTriangleNarrower() {
  const cache = new Map();
  const v = new THREE.Vector3();
  const tri = new THREE.Box3();

  // one [first corner, material index, world bounds] record per drawable triangle
  function describe(mesh) {
    const { geometry, material, matrixWorld } = mesh;
    const { index, attributes: { position }, drawRange } = geometry;
    const total = index ? index.count : position.count;
    const ranges = Array.isArray(material) ? geometry.groups : [{ start: 0, count: total }];
    const triangles = [];
    for (const r of ranges) {
      const start = Math.max(r.start, drawRange.start);
      const end = Math.min(total, r.start + r.count, drawRange.start + drawRange.count);
      for (let t = start; t < end; t += 3) {
        const corners = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k));
        tri.makeEmpty();
        for (const i of corners) tri.expandByPoint(v.fromBufferAttribute(position, i).applyMatrix4(matrixWorld));
        triangles.push({ corners, materialIndex: r.materialIndex ?? 0, bounds: tri.clone() });
      }
    }
    return triangles;
  }

  return (mesh, box) => {
    if (mesh.raycast !== THREE.Mesh.prototype.raycast || mesh.geometry.morphAttributes.position) return mesh;
    let triangles = cache.get(mesh);
    if (!triangles) cache.set(mesh, triangles = describe(mesh));
    const kept = triangles.filter((t) => t.bounds.intersectsBox(box));
    if (!kept.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', mesh.geometry.attributes.position);
    geometry.setIndex(kept.flatMap((t) => t.corners));
    if (Array.isArray(mesh.material)) kept.forEach((t, i) => geometry.addGroup(i * 3, 3, t.materialIndex));
    // the whole mesh's sphere still encloses the subset; recomputing it would walk every vertex
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    geometry.boundingSphere = mesh.geometry.boundingSphere;
    const stand = new THREE.Mesh(geometry, mesh.material);
    stand.matrixWorld.copy(mesh.matrixWorld);
    stand.layers.mask = mesh.layers.mask;
    stand.visible = mesh.visible;
    return stand;
  };
}

// Every live and static screen must have clear space in front of it: cast short
// rays off a spread of points on each screen triangle and report any other
// visible geometry within `clearance` metres (props clipping through monitors,
// wall dressing hidden behind pipes, and so on).
//
// Static scenery is merged into very large meshes, so before casting, each nearby
// mesh is narrowed to the triangles that reach this screen triangle's space.
export function auditScreenClearance(scene, screens, mats, { clearance = 0.5, skip = [] } = {}) {
  const screenMats = new Map();
  for (const [key, v] of Object.entries(screens || {})) if (v?.material) screenMats.set(v.material, key);
  (mats?.screens || []).forEach((m, i) => { if (!screenMats.has(m)) screenMats.set(m, `static${i}`); });
  scene.updateMatrixWorld(true);
  const meshes = [];
  scene.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.position) meshes.push(o); });
  // moving parts (sliding doors carry little signs) retract behind frames by design
  const skipped = new Set();
  for (const root of skip) root?.traverse?.((o) => skipped.add(o));
  const ray = new THREE.Raycaster();
  ray.layers.enableAll();
  ray.far = clearance;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = new THREE.Vector3(), p = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
  const q = new THREE.Vector3(), back = new THREE.Vector3();
  // dense barycentric grid (~7 cm apart on a 1 m screen) so thin slabs cannot slip between samples
  const samples = [];
  const N = 12;
  for (let i = 0; i < N; i++) for (let j = 0; i + j < N - 1; j++) samples.push([(i + 0.33) / N, (j + 0.33) / N]);
  const boxes = new Map(meshes.map((o) => {
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    return [o, o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)];
  }));
  const reach = new THREE.Box3();
  const solid = (hit, self) => hit.object !== self && hit.object.visible !== false && hit.object.material?.visible !== false
    && !(hit.object.material?.transparent && (hit.object.material.opacity ?? 1) < 0.25);
  const problems = [];
  let screenTris = 0;
  const narrow = createTriangleNarrower();
  // rays start 4 mm off the screen, so they end slightly beyond `reach`
  const cull = new THREE.Box3();
  for (const m of meshes) {
    const mats_ = Array.isArray(m.material) ? m.material : [m.material];
    const { index, attributes: { position } } = m.geometry;
    const total = index ? index.count : position.count;
    const groups = m.geometry.groups.length ? m.geometry.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const g of groups) {
      const key = screenMats.get(mats_[g.materialIndex ?? 0]);
      if (!key || skipped.has(m)) continue;
      for (let t = g.start; t < g.start + g.count; t += 3) {
        const vi = (k) => (index ? index.getX(t + k) : t + k);
        a.fromBufferAttribute(position, vi(0)).applyMatrix4(m.matrixWorld);
        b.fromBufferAttribute(position, vi(1)).applyMatrix4(m.matrixWorld);
        c.fromBufferAttribute(position, vi(2)).applyMatrix4(m.matrixWorld);
        n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
        screenTris++;
        reach.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c).expandByScalar(clearance);
        const near = meshes.filter((o) => o !== m && boxes.get(o).intersectsBox(reach));
        if (!near.length) continue;
        cull.copy(reach).expandByScalar(0.01);
        const targets = near.map((o) => narrow(o, cull)).filter(Boolean);
        for (const [u, v] of samples) {
          p.copy(a).multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v).addScaledVector(n, 0.004);
          // Look out from the screen, then back in from `clearance` away: a ray that starts
          // inside a prop poking through the screen only meets back faces, which are culled.
          ray.set(p, n);
          ray.far = clearance;
          let hit = ray.intersectObjects(targets, false).find((h) => solid(h, m));
          if (!hit) {
            ray.set(q.copy(p).addScaledVector(n, clearance), back.copy(n).negate());
            ray.far = clearance - 0.002;
            hit = ray.intersectObjects(targets, false).find((h) => solid(h, m));
            if (hit) hit = { ...hit, distance: clearance - hit.distance };
          }
          if (hit) {
            const at = hit.point.toArray().map((x) => x.toFixed(2)).join(', ');
            const col = hit.object.material?.color ? ` by #${hit.object.material.color.getHexString()}` : '';
            problems.push(`${key} facing (${n.toArray().map((x) => x.toFixed(1)).join(', ')}) blocked ${hit.distance.toFixed(2)} m out at (${at})${col}`);
            break;
          }
        }
      }
    }
  }
  return { screenTris, problems };
}

export async function runSpeedrun(ctx, { fast = true, overlay = false } = {}) {
  const {
    scene, mats, screens,
    controls, camera, starship, room, pod, ship, rover, shuttle, spaceMiner, sound,
    outside, space, interactables, life, codex, ui,
    missions, orbs, circuit, finale, synth, echoShards, bell, eva, settings,
    fauna, leviathan, leapOff, getSun, pack, deposits, wardens, gear, exoFx, biomes, sunShadow,
    goTo, actionFor, triggerRadarPulse, toggleOutsideView, leaveVehicle,
    capturePhoto, getPhotoCount,
    vault, rideLift, intro, comms, crew,
    tickWorld, isFading, resetExpedition, triggerHarmonicDawn, stopLoop, restartLoop,
  } = ctx;

  const hud = overlay ? createOverlay() : null;
  const started = performance.now();
  const checks = [];
  const interactedIds = new Set();
  const visitedZones = new Set();

  function record(name, ok, detail = '') {
    const entry = { name, ok: Boolean(ok), detail };
    checks.push(entry);
    if (hud) hud.add(entry);
    return entry.ok;
  }

  // Spin the real AudioContext up and wait for it to reach 'running' before the
  // audio checks drive the genuine update()/play() paths: the browser resumes
  // the context asynchronously, so an immediate drive races the resume and
  // intermittently reports a dead pad/hum. Bounded, so a headless machine that
  // never resumes fails the check with its own detail instead of hanging.
  async function ensureAudioRunning() {
    sound?.unlock?.();
    for (let i = 0; i < 150 && sound?.ctx?.state !== 'running'; i++) await nextFrame();
  }

  // Drive one lazy ambient voice through the real sound.update path: engage it
  // with `payload(true)`, assert its gain sits in (0, max], then (when the spec
  // names a `fade` check) disengage it with `payload(false)` and assert the
  // voice retired. `detail` formats the engaged voice for the record.
  async function verifyHum(spec, payload, detail) {
    try {
      await ensureAudioRunning();
      sound?.update?.({ zone: 'outdoors', camera, [spec.key]: payload(true), spaceMix: 0 });
      const after = sound?.[spec.hum];
      record(
        spec.engage,
        Boolean(after && after.gain > 0 && after.gain <= spec.max),
        after ? detail(after) : spec.missing,
      );
      if (spec.fade) {
        sound?.update?.({ zone: 'outdoors', camera, [spec.key]: payload(false), spaceMix: 0 });
        record(spec.fade, !sound?.[spec.hum], sound?.[spec.hum] ? spec.stayed : 'faded out');
      }
    } catch (err) {
      record(spec.error, false, String(err?.message || err));
    }
  }

  // A sky body's dusk shimmer: a derived state from the sun, never a stored hold.
  function verifySkyHum(spec) {
    return verifyHum(
      spec,
      (active) => ({ active, fade: active ? 1 : 0 }),
      (after) => `gain=${after.gain.toFixed(3)} · fade=${after.fade?.toFixed(2)}`,
    );
  }

  // A surface landmark's proximity hum, emitted `dy` above the landmark's base.
  async function verifyLandmarkHum(lm, spec) {
    if (!lm) {
      record(spec.engage, false, spec.absent);
      record(spec.error, false, spec.absent);
      return;
    }
    await verifyHum(
      spec,
      (active) => ({ x: lm.x, y: lm.y + spec.dy, z: lm.z, active, dist: spec.dist }),
      (after) => `gain=${after.gain.toFixed(3)} · dist=${after.dist}`,
    );
  }

  // One row of SKY_BODY_SPECS: the body hangs in the camera-following sky rig
  // with a visible mesh (plus optional radius bound / ring), or — for bodies
  // with live motion — passes its own `check`; then its dusk shimmer engages
  // and fades through the real sound.update path.
  async function verifySkyBody(spec) {
    const body = life?.cosmicSky?.[spec.body];
    if (spec.check) {
      if (!body) record(spec.name, false, spec.missing);
      else await spec.check(body);
    } else {
      const pos = body?.group?.position;
      record(
        spec.name,
        Boolean(pos && body.group.visible)
          && body.group.parent === outside.skyRig
          && Boolean(body.mesh && body.mesh.visible && body.mesh.parent === body.group)
          && (spec.maxRadius === undefined || body.radius < spec.maxRadius)
          && (!spec.ring || Boolean(body.ring && body.ring.visible)),
        pos ? `group@(${pos.x.toFixed(0)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(0)}) r=${Number(body.radius).toFixed(0)}` : 'missing group or body',
      );
    }
    if (spec.hum) await verifySkyHum(spec.hum);
  }

  // A surface landmark visit: assert the pristine pre-state, stand `standDx`
  // east of it on a spot the walker could actually occupy (no blocker buried
  // under the stand spot), gaze-trigger it through interactWith() with its
  // cue and milestone, run the landmark's own post-interaction checks, then
  // step back off so the pristine-reset assertion is unaffected.
  async function verifySurfaceLandmark(spec) {
    const lm = outside?.[spec.landmark];
    if (!lm) {
      record(`World: ${spec.landmark} exists`, false, 'landmark missing');
      return;
    }
    await spec.pre?.();
    const standX = lm.x + spec.standDx;
    const standY = ctx.groundHeight ? ctx.groundHeight(standX, lm.z) : lm.y;
    controls.teleport(new THREE.Vector3(standX, standY, lm.z), spec.yaw, 0);
    const name = spec.interact?.label?.replace(/^Interact: /, '') ?? spec.landmark;
    record(
      `World: ${name} stand spot is clear of blockers`,
      controls.canStandAt(standX, standY, lm.z),
      `stand@(${standX.toFixed(1)}, ${standY.toFixed(1)}, ${lm.z.toFixed(1)})`,
    );
    if (spec.interact) {
      const { id, label, cue, milestone, unrecorded } = spec.interact;
      simStep(0.05);
      await interactWith(id, {
        label,
        expectCue: cue,
        verify: () => codex.milestones.has(milestone) || unrecorded,
      });
    }
    await spec.run?.();
    const backX = lm.x + spec.backDx;
    controls.teleport(new THREE.Vector3(backX, ctx.groundHeight ? ctx.groundHeight(backX, lm.z) : lm.y, lm.z), -Math.PI / 2, 0);
    simStep(0.05);
  }

  // Advance simulation + doors + starship culling + interactables by dt.
  function simStep(dt) {
    tickWorld(dt);
  }

  // In fast mode the simulation drives the fade. Waiting for a render on
  // every step also advances it on the live clock, and on software rendering
  // a single intermediate frame can take over a second. Paint the arrival.
  async function waitFadeClear(maxMs = 6000) {
    const t0 = performance.now();
    let steps = 0;
    while (isFading()) {
      if (fast) simStep(0.05);
      else await nextFrame();
      steps++;
      if (fast ? steps > 200 : performance.now() - t0 > maxMs) throw new Error('Fade did not clear in time');
    }
    simStep(0.02);
    await nextFrame();
  }

  // Real physical walking along a sequence of [x, z] waypoints using Controls + KeyW!
  // Never bypasses Controls._free — any invisible wall or floor gap causes a stall failure.
  async function walkRoute(name, waypoints, { expectZone = null, tol = 0.55, maxStepsPerLeg = 450 } = {}) {
    if (controls.mode !== 'walk') controls.setMode('walk');
    controls.resetInput();
    controls.hurry = true;

    const dt = 0.04;
    let totalDist = 0;

    for (let i = 0; i < waypoints.length; i++) {
      const [tx, tz] = waypoints[i];
      let stalled = 0;
      let reached = false;
      let prevX = controls.pos.x;
      let prevZ = controls.pos.z;

      for (let step = 0; step < maxStepsPerLeg; step++) {
        const dx = tx - controls.pos.x;
        const dz = tz - controls.pos.z;
        const dist = Math.hypot(dx, dz);
        visitedZones.add(controls.zone);

        if (dist <= tol) {
          reached = true;
          break;
        }

        // Aim directly toward waypoint and hold W
        controls.yaw = Math.atan2(-dx, -dz);
        controls.pitch = 0;
        controls.keys.add('KeyW');
        simStep(dt);

        const moved = Math.hypot(controls.pos.x - prevX, controls.pos.z - prevZ);
        totalDist += moved;
        prevX = controls.pos.x;
        prevZ = controls.pos.z;

        if (moved < 0.005) {
          stalled++;
          if (stalled >= 18) break;
        } else {
          stalled = 0;
        }

        if (!fast && step % 2 === 0) await nextFrame();
      }

      controls.keys.delete('KeyW');
      if (!reached) {
        controls.hurry = false;
        controls.vel.set(0, 0, 0);
        const p = controls.pos;
        record(
          name,
          false,
          `blocked at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}) in zone "${controls.zone}" heading to (${tx.toFixed(2)}, ${tz.toFixed(2)})`,
        );
        return false;
      }
    }

    controls.hurry = false;
    controls.vel.set(0, 0, 0);
    simStep(0.02);
    visitedZones.add(controls.zone);
    await nextFrame();

    if (expectZone && controls.zone !== expectZone) {
      record(name, false, `reached end but zone="${controls.zone}" (expected "${expectZone}")`);
      return false;
    }
    record(name, true, `${totalDist.toFixed(1)}m · zone=${controls.zone}`);
    return true;
  }

  // Aim the live camera at a registered interactable, verify Interactables selects it, and trigger it.
  // `expectCue` additionally asserts the real sound.play() path fires that cue.
  async function interactWith(id, { verify = null, label = null, expectCue = null } = {}) {
    const name = label || `Interact: ${id}`;
    const item = interactables.items.find((it) => it.id === id);
    if (!item) {
      record(name, false, 'interactable not registered');
      return false;
    }
    const target = getItemPos(item, new THREE.Vector3());
    const eye = camera.position.clone();
    const { yaw, pitch } = yawPitchTo(eye, target);

    if (controls.mode === 'walk') {
      controls.yaw = yaw;
      controls.pitch = pitch;
      simStep(0.016);
    } else {
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      interactables.update(0.016, performance.now() / 1000, camera, {
        mode: controls.mode,
        aboard: camera.position.y > 2000,
        visibleZones: starship.visibleZones,
      });
    }

    const active = interactables.active;
    if (!active || active.id !== id) {
      const dist = eye.distanceTo(target);
      record(
        name,
        false,
        `not targeted (active=${active ? active.id : 'none'}, dist=${dist.toFixed(2)}m, maxDist=${item.maxDist ?? 4.2}m, mode=${controls.mode}, zone=${controls.zone})`,
      );
      return false;
    }

    let cueFailure = null;
    let triggered;
    if (expectCue && sound && typeof sound.play === 'function') {
      const played = [];
      let pristine = false;
      try {
        await ensureAudioRunning();
        const orig = sound.play;
        sound.play = (n, o) => { played.push(n); return orig.call(sound, n, o); };
        pristine = true;
        triggered = interactables.triggerActive();
        if (!played.includes(expectCue)) {
          cueFailure = `cue ${expectCue} not played (played: ${played.join(', ') || 'none'})`;
        }
      } finally {
        if (pristine) delete sound.play;
      }
    } else {
      triggered = interactables.triggerActive();
    }
    simStep(0.02);
    await nextFrame();

    if (cueFailure) {
      record(name, false, cueFailure);
      return false;
    }
    if (!triggered) {
      record(name, false, 'triggerActive returned false');
      return false;
    }
    if (verify) {
      const res = verify();
      if (res !== true) {
        record(name, false, typeof res === 'string' ? res : 'post-interaction verification failed');
        return false;
      }
    }
    interactedIds.add(id);
    record(name, true, active.action || 'OK');
    return true;
  }

  // Walk close enough to a dynamic moving target (like a drone) inside the current zone and interact.
  async function greetDrone(droneId) {
    const d = life.drones.find((x) => x.id === droneId);
    if (!d) {
      record(`Interact: drone-${droneId}`, false, 'drone missing');
      return false;
    }
    // Stand 2.0m away on an open spot (prefer current side toward drone)
    const target = d.worldPos.clone();
    const dx = target.x - controls.pos.x;
    const dz = target.z - controls.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 4.8) {
      const ratio = (dist - 2.2) / dist;
      // Anywhere within reach of it will do: a prop may stand on the straight line.
      await walkRoute(`Approach ${d.name}`, [[controls.pos.x + dx * ratio, controls.pos.z + dz * ratio]], { tol: 1.4 });
    }
    return interactWith(`drone-${droneId}`, {
      verify: () => d.greetT > 0 || 'drone did not react',
    });
  }

  try {
    // =========================================================================
    // 0. STRUCTURAL INVARIANTS (Catch unbounded cross-realm obstacles immediately)
    // =========================================================================
    const unbounded = controls.obstacles.filter((o) => o.y0 === undefined || o.y1 === undefined);
    record(
      'Invariant: all obstacles have vertical (y0/y1) bounds',
      unbounded.length === 0,
      unbounded.length ? `${unbounded.length} obstacle(s) missing y0/y1` : `${controls.obstacles.length} bounded obstacles`,
    );

    // Audio: sky shimmers and landmark hums are lazy voices. With nothing in
    // range only the static beds run; an engaged hum builds its own nodes,
    // and once silent past its grace it stops and disconnects them.
    try {
      await ensureAudioRunning();
      // The live game loop races these checks: it re-engages every dusk sky
      // shimmer on every frame (sun 0.3 < every duskStart), so the settle loop
      // below would outrun it or spin on a clock the loop keeps refilling.
      // Pause the loop for the lifecycle, then restore it — the same pattern
      // the mining-camp bed check uses further down the run.
      let loopStopped = false;
      try {
        stopLoop?.();
        loopStopped = true;
        const idleUpdate = (extra = {}) => sound?.update?.({ zone: 'bay', camera, spaceMix: 0, ...extra });
        // Retirement runs on the audio clock, so bound the wait by audio time
        // (plus a frame cap), not by wall-clock render speed.
        const settle = async (done) => {
          const t0 = sound?.ctx?.currentTime ?? 0;
          for (let i = 0; i < 900 && (sound?.ctx?.currentTime ?? Infinity) - t0 < 3; i++) {
            idleUpdate();
            if (done()) return true;
            if (!sound?.ctx || sound.ctx.state !== 'running') return 'context-not-running';
            await nextFrame();
          }
          idleUpdate();
          return done() ? true : 'timeout';
        };
        const idleOk = await settle(() => (sound?.ambientStats?.().voices.length ?? 1) === 0);
        const idle = sound?.ambientStats?.();
        record(
          'Audio: idle ambient voices stay unbuilt',
          idleOk === true && idle && idle.oscillators <= 20 && idle.panners <= 2,
          idle ? `oscillators=${idle.oscillators} · panners=${idle.panners} · voices=${idle.voices.join(',') || 'none'}` : 'no stats',
        );
        idleUpdate({ landmarks: { gate: { x: 0, y: 2, z: 0, active: true, dist: 8 } } });
        const engaged = sound?.ambientStats?.();
        record(
          'Audio: engaged landmark hum builds its voice',
          Boolean(engaged?.voices.includes('gate') && engaged.panners === idle.panners + 1 && sound?.gateHum),
          engaged ? `voices=${engaged.voices.join(',')} · panners=${engaged.panners}` : 'no stats',
        );
        const retired = await settle(() => !sound?.ambientStats?.().voices.includes('gate'));
        record(
          'Audio: silent landmark hum retires its voice',
          retired === true && !sound?.gateHum,
          retired === true ? 'stopped and disconnected' : `retire failed (${retired}): voices=${sound?.ambientStats?.().voices.join(',')}`,
        );
      } finally {
        if (loopStopped) restartLoop?.();
      }
    } catch (err) {
      record('Audio: ambient voice lifecycle never throws', false, String(err?.message || err));
    }

    // Every sky body hangs in the camera-following sky rig (not surfaceVista,
    // which fades out in orbit), so it reads identically from Serath, the belt
    // and orbit. A regression would only be caught by a human staring at the
    // sky — assert the wiring through the shared table instead. Each body's
    // dusk shimmer engages through the real sound.update path and fades as
    // the sun climbs back — a derived state, never a stored hold.
    const SKY_BODY_SPECS = [
      // The Indigo Giant hangs in the camera-following sky rig (not surfaceVista,
      // which fades out in orbit), so it reads identically from Serath, the belt
      // and orbit. A regression here would only be caught by a human staring at
      // the sky — assert the wiring instead.
      {
        body: 'giant',
        name: 'World: Indigo Giant hangs in the sky rig',
        ring: true,
      },
      // The Lantern Dwarf hangs in the same camera-following sky rig — a faint
      // ember beacon in the western sky, distinct in size and hue from the twin
      // moon and the Indigo Giant. A regression here would only be caught by a
      // human staring at the sky — assert the wiring instead.
      {
        body: 'lantern',
        name: 'World: Lantern Dwarf hangs in the sky rig',
        maxRadius: 40,
        hum: { key: 'lantern', hum: 'lanternHum', max: 0.04,
          engage: 'Audio: Lantern Dwarf glimmer engages at dusk', missing: 'glimmer did not engage',
          fade: 'Audio: Lantern Dwarf glimmer fades as the sun climbs', stayed: 'glimmer stayed engaged',
          error: 'Audio: Lantern Dwarf glimmer never throws' },
      },
      // The Frostmere hangs in the same camera-following sky rig — a pale frost
      // world in the low eastern sky, distinct in size and hue from the twin
      // moon, the Indigo Giant and the Lantern Dwarf. A regression here would
      // only be caught by a human staring at the sky — assert the wiring instead.
      {
        body: 'frostmere',
        name: 'World: Frostmere hangs in the sky rig',
        maxRadius: 30,
        hum: { key: 'frost', hum: 'frostHum', max: 0.035,
          engage: 'Audio: Frostmere cold shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Frostmere cold shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Frostmere cold shimmer never throws' },
      },
      // The Saltmere hangs in the same camera-following sky rig — a wide, pale
      // salt world in the low sky, distinct in size and hue from the twin moon,
      // the Indigo Giant, the Lantern Dwarf and the Frostmere. A regression here
      // would only be caught by a human staring at the sky — assert the wiring.
      {
        body: 'saltmere',
        name: 'World: Saltmere hangs in the sky rig',
        maxRadius: 40,
        hum: { key: 'salt', hum: 'saltHum', max: 0.032,
          engage: 'Audio: Saltmere wide shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Saltmere wide shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Saltmere wide shimmer never throws' },
      },
      // The Dunemere hangs in the same camera-following sky rig — a wide, ochre
      // pan in the low center sky, distinct in size and hue from the twin moon,
      // the Indigo Giant, the Lantern Dwarf, the Frostmere and the Saltmere. A
      // regression here would only be caught by a human staring at the sky —
      // assert the wiring instead.
      {
        body: 'dunemere',
        name: 'World: Dunemere hangs in the sky rig',
        maxRadius: 40,
        hum: { key: 'dune', hum: 'duneHum', max: 0.03,
          engage: 'Audio: Dunemere warm shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Dunemere warm shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Dunemere warm shimmer never throws' },
      },
      // The Riftmere hangs in the same camera-following sky rig — a wide, dark
      // rift world in the eastern low sky, distinct in size and hue from the twin
      // moon, the Indigo Giant, the Lantern Dwarf, the Frostmere, the Saltmere
      // and the Dunemere. A regression here would only be caught by a human
      // staring at the sky — assert the wiring instead.
      {
        body: 'riftmere',
        name: 'World: Riftmere hangs in the sky rig',
        maxRadius: 40,
        hum: { key: 'rift', hum: 'riftHum', max: 0.03,
          engage: 'Audio: Riftmere ember shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Riftmere ember shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Riftmere ember shimmer never throws' },
      },
      // The Tidemere hangs in the same camera-following sky rig — a wide, calm
      // teal tide world in the far eastern sky, distinct in size and hue from the
      // twin moon, the Indigo Giant, the Lantern Dwarf, the Frostmere, the Saltmere,
      // the Dunemere and the Riftmere. A regression here would only be caught by a
      // human staring at the sky — assert the wiring instead.
      {
        body: 'tidemere',
        name: 'World: Tidemere hangs in the sky rig',
        maxRadius: 40,
        hum: { key: 'tide', hum: 'tideHum', max: 0.03,
          engage: 'Audio: Tidemere lapping shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Tidemere lapping shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Tidemere lapping shimmer never throws' },
      },
      // The Shardmere hangs in the same camera-following sky rig — a faceted
      // crystal world in the northwestern sky with a bright meridian seam,
      // distinct in size, hue and faceting from the twin moon, the Indigo Giant,
      // the Lantern Dwarf, the Frostmere, the Saltmere, the Dunemere, the Riftmere
      // and the Tidemere. A regression here would only be caught by a human
      // staring at the sky — assert the wiring instead.
      {
        body: 'shardmere',
        name: 'World: Shardmere hangs in the sky rig',
        maxRadius: 40,
        hum: { key: 'shard', hum: 'shardHum', max: 0.035,
          engage: 'Audio: Shardmere glass shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Shardmere glass shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Shardmere glass shimmer never throws' },
      },
      // The Umbral Moon is a small dark moonlet orbiting the Indigo Giant —
      // smaller than every landmark in the sky and the only body that actually
      // orbits the Giant. A regression here would only be caught by a human
      // staring at the sky — assert the wiring, the orbit and the animation.
      {
        body: 'moonlet',
        name: 'World: Umbral Moon orbits the Indigo Giant',
        missing: 'moonlet missing',
        check: (moonlet) => {
          const giant = life?.cosmicSky?.giant;
          const orbitA = moonlet.group.position.clone();
          simStep(0.2); // live frame advances the orbit
          const orbitB = moonlet.group.position.clone();
          record(
            'World: Umbral Moon orbits the Indigo Giant',
            Boolean(moonlet.group?.visible)
              && moonlet.group.parent === giant?.group
              && Boolean(moonlet.mesh && moonlet.mesh.visible && moonlet.mesh.parent === moonlet.group)
              && moonlet.radius < 24
              && orbitB.distanceTo(orbitA) > 0.5,
            `group@(${moonlet.group.position.x.toFixed(1)}, ${moonlet.group.position.y.toFixed(1)}, ${moonlet.group.position.z.toFixed(1)}) r=${moonlet.radius.toFixed(0)} Δ=${orbitB.distanceTo(orbitA).toFixed(2)}`,
          );
        },
        hum: { key: 'umbral', hum: 'umbralHum', max: 0.03,
          engage: 'Audio: Umbral Moon rim glimmer engages at dusk', missing: 'glimmer did not engage',
          fade: 'Audio: Umbral Moon rim glimmer fades as the sun climbs', stayed: 'glimmer stayed engaged',
          error: 'Audio: Umbral Moon rim glimmer never throws' },
      },
      // The Vigil is a small dark beacon world in the high eastern sky with a
      // warm light sweeping slowly around the body — the one active, moving
      // light in the whole sky, distinct in size and hue from every other
      // landmark in the sky. A regression here would only be caught by a human
      // staring at the sky — assert the wiring and the live drift.
      {
        body: 'vigil',
        name: 'World: Vigil sweeps the high eastern sky',
        missing: 'vigil missing',
        check: (vigil) => {
          const driftA = vigil.group.position.y;
          const haloA = vigil.halo?.position?.clone?.();
          simStep(0.5); // live frame advances the drift and the shader clock
          const driftB = vigil.group.position.y;
          const haloB = vigil.halo?.position?.clone?.();
          const haloAfter = vigil.haloMat?.opacity ?? 0;
          record(
            'World: Vigil sweeps the high eastern sky',
            Boolean(vigil.group?.visible)
              && vigil.group.parent === outside.skyRig
              && Boolean(vigil.mesh && vigil.mesh.visible && vigil.mesh.parent === vigil.group)
              && Boolean(vigil.halo && vigil.halo.visible && vigil.halo.parent === vigil.group)
              && Boolean(haloA && haloB && haloB.distanceTo(haloA) > 0.5)
              && haloB?.y !== undefined && Math.abs(haloB.y) < 0.5
              && haloAfter > 0.05
              && vigil.radius < 26
              && driftB !== driftA,
            `group@(${vigil.group.position.x.toFixed(0)}, ${vigil.group.position.y.toFixed(1)}, ${vigil.group.position.z.toFixed(0)}) r=${vigil.radius.toFixed(0)} Δ=${(driftB - driftA).toFixed(3)} halo=${haloAfter.toFixed(2)} haloΔ=${haloA && haloB ? haloB.distanceTo(haloA).toFixed(1) : '?'}`,
          );
        },
        hum: { key: 'vigil', hum: 'vigilHum', max: 0.03,
          engage: 'Audio: Vigil beacon pulse engages at dusk', missing: 'pulse did not engage',
          fade: 'Audio: Vigil beacon pulse fades as the sun climbs', stayed: 'pulse stayed engaged',
          error: 'Audio: Vigil beacon pulse never throws' },
      },
      // The Aurora is a living veil of teal light draped across the high sky —
      // the one sky landmark that is not a body: a wide plane carrying a
      // slow-drifting fbm shader, brightest deep in the dusk, never stored,
      // never interactive. A regression here would only be caught by a human
      // staring at the sky — assert the wiring, the live clock and the dusk-derived opacity.
      {
        body: 'aurora',
        name: 'World: Aurora veils the high sky',
        missing: 'aurora missing',
        check: (aurora) => {
          const u0 = aurora.uniforms?.uTime?.value ?? 0;
          const o0 = aurora.uniforms?.uOpacity?.value ?? 0;
          const y0 = aurora.mesh?.position?.y ?? 0;
          simStep(0.5); // live frame advances the clock and the drift
          const u1 = aurora.uniforms?.uTime?.value ?? 0;
          const o1 = aurora.uniforms?.uOpacity?.value ?? 0;
          const y1 = aurora.mesh?.position?.y ?? 0;
          record(
            'World: Aurora veils the high sky',
            Boolean(aurora.mesh?.visible)
              && aurora.group?.parent === outside.skyRig
              && aurora.mesh?.parent === aurora.group
              && u1 > u0
              && o0 > 0 && o1 > 0
              && y1 !== y0,
            `group@(${aurora.mesh.position.x.toFixed(0)}, ${aurora.mesh.position.y.toFixed(1)}, ${aurora.mesh.position.z.toFixed(0)}) clock=${(u1 - u0).toFixed(2)}s veil=${o1.toFixed(2)} Δy=${(y1 - y0).toFixed(2)}`,
          );
        },
        hum: { key: 'aurora', hum: 'auroraHum', max: 0.03,
          engage: 'Audio: Aurora veil shimmer engages at dusk', missing: 'veil shimmer did not engage',
          fade: 'Audio: Aurora veil shimmer fades as the sun climbs', stayed: 'veil shimmer stayed engaged',
          error: 'Audio: Aurora veil shimmer never throws' },
      },
      // The Stormmere is the one body in the sky with weather — a turbulent
      // storm world hanging high in the western sky above the outpost, distinct
      // in silhouette from every smooth pan: fbm-warped bands and a compact
      // dark storm-eye spot with spiral arms. A regression here would only be
      // caught by a human staring at the sky — assert the wiring, the live
      // drift and the shader clock instead.
      {
        body: 'stormmere',
        name: 'World: Stormmere hangs above the western sky',
        missing: 'stormmere missing',
        check: (stormmere) => {
          const driftA = stormmere.group.position.y;
          const u0 = stormmere.uniforms?.uTime?.value ?? 0;
          simStep(0.5); // live frame advances the drift and the shader clock
          const driftB = stormmere.group.position.y;
          const u1 = stormmere.uniforms?.uTime?.value ?? 0;
          record(
            'World: Stormmere hangs above the western sky',
            Boolean(stormmere.group?.visible)
              && stormmere.group.parent === outside.skyRig
              && Boolean(stormmere.mesh && stormmere.mesh.visible && stormmere.mesh.parent === stormmere.group)
              && u1 > u0
              && stormmere.radius > 40 && stormmere.radius < 52
              && driftB !== driftA,
            `group@(${stormmere.group.position.x.toFixed(0)}, ${stormmere.group.position.y.toFixed(1)}, ${stormmere.group.position.z.toFixed(0)}) r=${stormmere.radius.toFixed(0)} Δ=${(driftB - driftA).toFixed(3)}`,
          );
        },
        hum: { key: 'stormmere', hum: 'stormmereHum', max: 0.03,
          engage: 'Audio: Stormmere gust drone engages at dusk', missing: 'gust drone did not engage',
          fade: 'Audio: Stormmere gust drone fades as the sun climbs', stayed: 'gust drone stayed engaged',
          error: 'Audio: Stormmere gust drone never throws' },
      },
      // The Phasemere is the one body in the sky with a hard-edged crescent
      // terminator instead of a soft gradient-lit face — a phased moon-like
      // body hanging low in the eastern-center sky between the Frostmere and
      // the Riftmere, distinct in hue and behavior from every smooth pan.
      // A regression here would only be caught by a human staring at the sky
      // — assert the wiring, the live drift and the shader clock instead.
      {
        body: 'phasemere',
        name: 'World: Phasemere hangs in the eastern-center sky',
        missing: 'phasemere missing',
        check: (phasemere) => {
          const driftA = phasemere.group.position.y;
          const u0 = phasemere.uniforms?.uTime?.value ?? 0;
          simStep(0.5); // live frame advances the drift and the shader clock
          const driftB = phasemere.group.position.y;
          const u1 = phasemere.uniforms?.uTime?.value ?? 0;
          record(
            'World: Phasemere hangs in the eastern-center sky',
            Boolean(phasemere.group?.visible)
              && phasemere.group.parent === outside.skyRig
              && Boolean(phasemere.mesh && phasemere.mesh.visible && phasemere.mesh.parent === phasemere.group)
              && u1 > u0
              && phasemere.radius > 20 && phasemere.radius < 32
              && driftB !== driftA,
            `group@(${phasemere.group.position.x.toFixed(0)}, ${phasemere.group.position.y.toFixed(1)}, ${phasemere.group.position.z.toFixed(0)}) r=${phasemere.radius.toFixed(0)} Δ=${(driftB - driftA).toFixed(3)}`,
          );
        },
        hum: { key: 'phase', hum: 'phaseHum', max: 0.03,
          engage: 'Audio: Phasemere cool shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Phasemere cool shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Phasemere cool shimmer never throws' },
      },
      // The Halomere is the one body in the sky that is a proper ring instead
      // of a pan or a sphere — a complete torus carrying slow-sweeping bands
      // and a bead of light riding the frame — hanging high in the center sky
      // between the Vigil and the Stormmere. A regression here would only be
      // caught by a human staring at the sky — assert the wiring, the live
      // drift and the shader clock instead.
      {
        body: 'halo',
        name: 'World: Halomere hangs in the high sky',
        missing: 'halo missing',
        check: (halo) => {
          const driftA = halo.group.position.y;
          const u0 = halo.uniforms?.uTime?.value ?? 0;
          simStep(0.5); // live frame advances the drift and the shader clock
          const driftB = halo.group.position.y;
          const u1 = halo.uniforms?.uTime?.value ?? 0;
          record(
            'World: Halomere hangs in the high sky',
            Boolean(halo.group?.visible)
              && halo.group.parent === outside.skyRig
              && Boolean(halo.mesh && halo.mesh.visible && halo.mesh.parent === halo.group)
              && u1 > u0
              && halo.radius > 28 && halo.radius < 46
              && driftB !== driftA,
            `group@(${halo.group.position.x.toFixed(0)}, ${halo.group.position.y.toFixed(1)}, ${halo.group.position.z.toFixed(0)}) r=${halo.radius.toFixed(0)} Δ=${(driftB - driftA).toFixed(3)}`,
          );
        },
        hum: { key: 'halo', hum: 'haloHum', max: 0.03,
          engage: 'Audio: Halomere ring shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Halomere ring shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Halomere ring shimmer never throws' },
      },
      // The Armillary is the one body in the sky that is an orbit set rather
      // than a single shape — three perpendicular rings sweeping around a
      // small amber heart, an echo of the frontier's Orrery carried into the
      // sky itself. A regression here would only be caught by a human staring
      // at the sky — assert the wiring, the live drift, the shader clock and
      // that the rings actually sweep.
      {
        body: 'armillary',
        name: 'World: Armillary hangs in the high sky',
        missing: 'armillary missing',
        check: (armillary) => {
          const driftA = armillary.group.position.y;
          const u0 = armillary.uniforms?.uTime?.value ?? 0;
          const ringA = armillary.rings?.[0]?.rotation?.x ?? 0;
          const ringC = armillary.rings?.[2]?.rotation?.z ?? 0;
          simStep(0.5); // live frame advances the drift, the shader clock and the rings
          const driftB = armillary.group.position.y;
          const u1 = armillary.uniforms?.uTime?.value ?? 0;
          const ringB = armillary.rings?.[0]?.rotation?.x ?? 0;
          const ringD = armillary.rings?.[2]?.rotation?.z ?? 0;
          record(
            'World: Armillary hangs in the high sky',
            Boolean(armillary.group?.visible)
              && armillary.group.parent === outside.skyRig
              && Boolean(armillary.mesh && armillary.mesh.visible && armillary.mesh.parent === armillary.group)
              && Array.isArray(armillary.rings) && armillary.rings.length === 3
              && armillary.rings.every((ring) => ring.visible && ring.parent === armillary.group)
              && Boolean(armillary.halo && armillary.halo.visible && armillary.halo.parent === armillary.group)
              && u1 > u0
              && armillary.radius > 28 && armillary.radius < 42
              && driftB !== driftA
              && ringB !== ringA
              && ringD !== ringC,
            `group@(${armillary.group.position.x.toFixed(0)}, ${armillary.group.position.y.toFixed(1)}, ${armillary.group.position.z.toFixed(0)}) r=${armillary.radius.toFixed(0)} Δ=${(driftB - driftA).toFixed(3)} ringsΔ=${(ringB - ringA).toFixed(3)}`,
          );
        },
        hum: { key: 'armillary', hum: 'armillaryHum', max: 0.03,
          engage: 'Audio: Armillary chime shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Armillary chime shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Armillary chime shimmer never throws' },
      },
      // The Ringmere hangs in the same camera-following sky rig — a small,
      // bright ringed pearl world hanging low in the far western sky beyond the
      // Lantern Dwarf, the one body in the sky with a broad flat ring band.
      // A regression here would only be caught by a human staring at the sky —
      // assert the wiring, the live drift and the ring instead.
      {
        body: 'ringmere',
        name: 'World: Ringmere hangs in the sky rig',
        missing: 'ringmere missing',
        check: (ringmere) => {
          const driftA = ringmere.group.position.y;
          simStep(0.2); // live frame advances the drift
          const driftB = ringmere.group.position.y;
          record(
            'World: Ringmere hangs in the sky rig',
            Boolean(ringmere.group?.visible)
              && ringmere.group.parent === outside.skyRig
              && Boolean(ringmere.mesh && ringmere.mesh.visible && ringmere.mesh.parent === ringmere.group)
              && Boolean(ringmere.ring && ringmere.ring.visible && ringmere.ring.parent === ringmere.group)
              && ringmere.radius < 24
              && driftB !== driftA,
            `group@(${ringmere.group.position.x.toFixed(0)}, ${ringmere.group.position.y.toFixed(1)}, ${ringmere.group.position.z.toFixed(0)}) r=${ringmere.radius.toFixed(0)} Δ=${(driftB - driftA).toFixed(3)}`,
          );
        },
        hum: { key: 'ringmere', hum: 'ringmereHum', max: 0.03,
          engage: 'Audio: Ringmere bell shimmer engages at dusk', missing: 'shimmer did not engage',
          fade: 'Audio: Ringmere bell shimmer fades as the sun climbs', stayed: 'shimmer stayed engaged',
          error: 'Audio: Ringmere bell shimmer never throws' },
      },
      // The Ember Comet is a slow-burning ember world crossing the high sky —
      // not the 1.1-second shooting star, not a milestone, not catchable. A
      // regression here would only be caught by a human staring at the sky, so
      // the wiring, the live clock and the arc are asserted directly.
      {
        body: 'comet',
        name: 'World: Ember Comet arcs across the sky rig',
        missing: 'comet missing',
        check: (comet) => {
          life.cosmicSky.triggerComet?.();
          simStep(0.02); // first live frame — the tail clock stamps itself
          const u0 = comet.uniforms?.uTime?.value ?? 0;
          simStep(0.05);
          const u1 = comet.uniforms?.uTime?.value ?? 0;
          const cs = life.cosmicSky.cometState?.();
          record(
            'World: Ember Comet arcs across the sky rig',
            Boolean(comet.group?.visible)
              && comet.group.parent === outside.skyRig
              && Boolean(comet.head && comet.tail && comet.core)
              && Boolean(cs?.active)
              && u1 > u0,
            `group@(${comet.group.position.x.toFixed(0)}, ${comet.group.position.y.toFixed(1)}, ${comet.group.position.z.toFixed(0)}) fade=${cs?.fade?.toFixed(2)} clock=${(u1 - u0).toFixed(2)}s`,
          );
          // The comet is derived, never a stored hold: retire it so the rest of
          // the run is unaffected.
          life.cosmicSky.resetComet?.();
        },
        hum: { key: 'comet', hum: 'cometHum', max: 0.035,
          engage: 'Audio: Ember Comet glimmer engages', missing: 'glimmer did not engage',
          fade: 'Audio: Ember Comet glimmer fades when unreadable', stayed: 'glimmer stayed engaged',
          error: 'Audio: Ember Comet glimmer never throws' },
      },
    ];
    for (const spec of SKY_BODY_SPECS) await verifySkyBody(spec);

    // The Stillwater Lagoon hangs in the open western plains, not in the sky rig:
    // a shallow pool with a glossy skin that shimmers over time. A regression
    // here would only be caught by a walk out to the frontier — assert the wiring
    // and the shader clock instead.
    const lagoon = outside?.lagoon;
    if (!lagoon) {
      record('World: Stillwater Lagoon holds still water', false, 'lagoon missing');
    } else {
      const t0 = lagoon.uniforms?.uTime?.value ?? 0;
      simStep(0.05);
      const t1 = lagoon.uniforms?.uTime?.value ?? 0;
      record(
        'World: Stillwater Lagoon holds still water',
        Boolean(lagoon.water?.visible)
          && lagoon.water.parent === outside.group
          && lagoon.radius > 6 && lagoon.radius < 13
          && t1 > t0,
        `group@(${lagoon.x.toFixed(0)}, ${lagoon.y.toFixed(1)}, ${lagoon.z.toFixed(0)}) r=${lagoon.radius.toFixed(1)} lap=${(t1 - t0).toFixed(2)}s`,
      );
      record(
        'World: Stillwater Lagoon shore cup hangs',
        Boolean(lagoon.dais)
          && Boolean(lagoon.daisGroup?.parent === outside.group)
          && Boolean(lagoon.trough && lagoon.post)
          && Boolean(lagoon.ring && lagoon.ring.parent === outside.group && !lagoon.ring.visible)
          && lagoon.dais.r > 0.9 && lagoon.dais.r < 2.2,
        lagoon.dais
          ? `dais@(${lagoon.dais.x.toFixed(0)}, ${lagoon.dais.y.toFixed(1)}, ${lagoon.dais.z.toFixed(0)}) r=${lagoon.dais.r.toFixed(1)}`
          : 'shore cup missing',
      );
    }

    // The Hollow Spire is a broken survey tower on the far western mesa rim —
    // a derelict ruin, not an engineered waymark. A regression would be caught
    // by a human walking out to the far plains — assert the wiring instead.
    const hollow = outside?.hollow;
    if (!hollow) {
      record('World: Hollow Spire hangs on the western rim', false, 'hollow spire missing');
    } else {
      record(
        'World: Hollow Spire hangs on the western rim',
        Boolean(hollow.group?.visible && hollow.group.parent === outside.group)
          && Boolean(hollow.ring && hollow.ring.parent === outside.group && !hollow.ring.visible)
          && Boolean(hollow.beam && hollow.beam.parent === outside.group && !hollow.beam.visible)
          && Boolean(hollow.collar && hollow.collar.parent === outside.group && !hollow.collar.visible)
          && !hollow.isHeld()
          && hollow.radius >= 2.5,
        `group@(${hollow.x.toFixed(0)}, ${hollow.y.toFixed(1)}, ${hollow.z.toFixed(0)}) r=${hollow.radius.toFixed(1)} held=${hollow.isHeld()}`,
      );
    }

    // The Driftstones are a ring of nine basalt stones on the western plains
    // between the Lagoon and the Hollow Spire — a derived, never-armed landmark.
    // A regression would be caught by a human walking out to the far plains —
    // assert the wiring instead.
    const drift = outside?.drift;
    if (!drift) {
      record('World: Driftstones hang in the western plains', false, 'driftstones missing');
    } else {
      record(
        'World: Driftstones hang in the western plains',
        Boolean(drift.group?.visible && drift.group.parent === outside.group)
          && Boolean(drift.ring && drift.ring.parent === outside.group && !drift.ring.visible)
          && drift.radius >= 2.5,
        `group@(${drift.x.toFixed(0)}, ${drift.y.toFixed(1)}, ${drift.z.toFixed(0)}) r=${drift.radius.toFixed(1)}`,
      );
    }

    // The Dusk Gate is a standing-stone waymark on the far western plains,
    // past the Driftstones — a derived, never-armed landmark. A regression
    // would be caught by a human walking out to the far west — assert the
    // wiring instead.
    const gate = outside?.gate;
    if (!gate) {
      record('World: Dusk Gate hangs on the far western plains', false, 'dusk gate missing');
    } else {
      record(
        'World: Dusk Gate hangs on the far western plains',
        Boolean(gate.group?.visible && gate.group.parent === outside.group)
          && Boolean(gate.ring && gate.ring.parent === outside.group && !gate.ring.visible)
          && gate.radius >= 2.5,
        `group@(${gate.x.toFixed(0)}, ${gate.y.toFixed(1)}, ${gate.z.toFixed(0)}) r=${gate.radius.toFixed(1)}`,
      );
    }

    // Audio: every derived surface landmark's own voice engages through the
    // real sound.update path while the player is near it and fades when it is
    // quiet — lazy voices, built on engage and retired on fade.
    const LANDMARK_HUM_SPECS = [
      { landmark: 'gate', absent: 'dusk gate missing', dy: 2.4, dist: 8,
        key: 'gate', hum: 'gateHum', max: 0.11,
        engage: 'Audio: Dusk Gate warm triad engages', missing: 'triad did not engage',
        fade: 'Audio: Dusk Gate warm triad fades when unreadable', stayed: 'triad stayed engaged',
        error: 'Audio: Dusk Gate warm triad never throws' },
      { landmark: 'shelter', absent: 'wayside shelter missing', dy: 2.3, dist: 8,
        key: 'shelter', hum: 'shelterHum', max: 0.09,
        engage: 'Audio: Wayside Shelter glow engages', missing: 'glow did not engage',
        fade: 'Audio: Wayside Shelter glow fades when unreadable', stayed: 'glow stayed engaged',
        error: 'Audio: Wayside Shelter glow never throws' },
      { landmark: 'well', absent: 'dry well missing', dy: 2.6, dist: 8,
        key: 'well', hum: 'wellHum', max: 0.09,
        engage: 'Audio: Dry Well drone engages', missing: 'drone did not engage',
        fade: 'Audio: Dry Well drone fades when unreadable', stayed: 'drone stayed engaged',
        error: 'Audio: Dry Well drone never throws' },
      { landmark: 'crag', absent: 'pale crag missing', dy: 2.4, dist: 8,
        key: 'crag', hum: 'cragHum', max: 0.07,
        engage: 'Audio: Pale Crag shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Pale Crag shimmer fades when unreadable', stayed: 'shimmer stayed engaged',
        error: 'Audio: Pale Crag shimmer never throws' },
      { landmark: 'cairn', absent: 'amber cairn missing', dy: 2.2, dist: 8,
        key: 'cairn', hum: 'cairnHum', max: 0.07,
        engage: 'Audio: Amber Cairn chime shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Amber Cairn chime shimmer fades when unreadable', stayed: 'shimmer stayed engaged',
        error: 'Audio: Amber Cairn chime shimmer never throws' },
      { landmark: 'horn', absent: 'gale horn missing', dy: 2.4, dist: 8,
        key: 'horn', hum: 'hornHum', max: 0.09,
        engage: 'Audio: Gale Horn swell engages', missing: 'swell did not engage',
        fade: 'Audio: Gale Horn swell fades when quiet', stayed: 'swell stayed engaged',
        error: 'Audio: Gale Horn swell never throws' },
      { landmark: 'bell', absent: 'dust bell missing', dy: 1.3, dist: 8,
        key: 'bell', hum: 'bellHum', max: 0.06,
        engage: 'Audio: Dust Bell hum engages', missing: 'hum did not engage',
        fade: 'Audio: Dust Bell hum fades when quiet', stayed: 'hum stayed engaged',
        error: 'Audio: Dust Bell hum never throws' },
      { landmark: 'hearth', absent: 'hearth missing', dy: 1.05, dist: 8,
        key: 'hearth', hum: 'hearthHum', max: 0.06,
        engage: 'Audio: Hearth hum engages', missing: 'hum did not engage',
        fade: 'Audio: Hearth hum fades when quiet', stayed: 'hum stayed engaged',
        error: 'Audio: Hearth hum never throws' },
      { landmark: 'sunstalk', absent: 'sunstalk missing', dy: 2.1, dist: 8,
        key: 'sunstalk', hum: 'sunstalkHum', max: 0.06,
        engage: 'Audio: Sunstalk hum engages', missing: 'hum did not engage',
        fade: 'Audio: Sunstalk hum fades when quiet', stayed: 'hum stayed engaged',
        error: 'Audio: Sunstalk hum never throws' },
      { landmark: 'hourglass', absent: 'hourglass missing', dy: 1.55, dist: 8,
        key: 'hourglass', hum: 'hourglassHum', max: 0.058,
        engage: 'Audio: Hourglass shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Hourglass shimmer fades when quiet', stayed: 'shimmer stayed engaged',
        error: 'Audio: Hourglass shimmer never throws' },
      { landmark: 'sagetree', absent: 'sagetree missing', dy: 5.4, dist: 8,
        key: 'sagetree', hum: 'sagetreeHum', max: 0.055,
        engage: 'Audio: Sage Tree shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Sage Tree shimmer fades when quiet', stayed: 'shimmer stayed engaged',
        error: 'Audio: Sage Tree shimmer never throws' },
      { landmark: 'glowcap', absent: 'glowcap missing', dy: 1.15, dist: 8,
        key: 'glowcap', hum: 'glowcapHum', max: 0.055,
        engage: 'Audio: Glowcap Ring shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Glowcap Ring shimmer fades when quiet', stayed: 'shimmer stayed engaged',
        error: 'Audio: Glowcap Ring shimmer never throws' },
      { landmark: 'roost', absent: 'roost missing', dy: 2.5, dist: 8,
        key: 'roost', hum: 'roostHum', max: 0.055,
        engage: 'Audio: Moth Roost flutter engages', missing: 'shimmer did not engage',
        fade: 'Audio: Moth Roost flutter fades when quiet', stayed: 'flutter stayed engaged',
        error: 'Audio: Moth Roost flutter never throws' },
      { landmark: 'compass', absent: 'compass missing', dy: 3.3, dist: 8,
        key: 'compass', hum: 'compassHum', max: 0.058,
        engage: 'Audio: Compass brass read engages', missing: 'shimmer did not engage',
        fade: 'Audio: Compass brass read fades when quiet', stayed: 'shimmer stayed engaged',
        error: 'Audio: Compass brass read never throws' },
      { landmark: 'orrery', absent: 'orrery missing', dy: 2.9, dist: 8,
        key: 'orrery', hum: 'orreryHum', max: 0.058,
        engage: 'Audio: Orrery clockwork breath engages', missing: 'shimmer did not engage',
        fade: 'Audio: Orrery clockwork breath fades when quiet', stayed: 'breath stayed engaged',
        error: 'Audio: Orrery clockwork breath never throws' },
      { landmark: 'lanternpost', absent: 'lantern post missing', dy: 3.6, dist: 8,
        key: 'lanternpost', hum: 'lanternpostHum', max: 0.055,
        engage: 'Audio: Lantern Post lamp glow engages', missing: 'shimmer did not engage',
        fade: 'Audio: Lantern Post lamp glow fades when quiet', stayed: 'lamp glow stayed engaged',
        error: 'Audio: Lantern Post lamp glow never throws' },
      { landmark: 'chimetree', absent: 'chime tree missing', dy: 3.85, dist: 8,
        key: 'chimetree', hum: 'chimetreeHum', max: 0.058,
        engage: 'Audio: Chime Tree quartz breath engages', missing: 'shimmer did not engage',
        fade: 'Audio: Chime Tree quartz breath fades when quiet', stayed: 'quartz breath stayed engaged',
        error: 'Audio: Chime Tree quartz breath never throws' },
      { landmark: 'ribcage', absent: 'fossil ribcage missing', dy: 2.6, dist: 8,
        key: 'ribcage', hum: 'ribcageHum', max: 0.056,
        engage: 'Audio: Fossil Ribcage bone breath engages', missing: 'shimmer did not engage',
        fade: 'Audio: Fossil Ribcage bone breath fades when quiet', stayed: 'bone breath stayed engaged',
        error: 'Audio: Fossil Ribcage bone breath never throws' },
      { landmark: 'starwell', absent: 'starwell missing', dy: 0.85, dist: 8,
        key: 'starwell', hum: 'starwellHum', max: 0.07,
        engage: 'Audio: Starwell shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Starwell shimmer fades when quiet', stayed: 'shimmer stayed engaged',
        error: 'Audio: Starwell shimmer never throws' },
      { landmark: 'dial', absent: 'sundial missing', dy: 2.9, dist: 8,
        key: 'dial', hum: 'dialHum', max: 0.07,
        engage: 'Audio: Sundial shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Sundial shimmer fades when unreadable', stayed: 'shimmer stayed engaged',
        error: 'Audio: Sundial shimmer never throws' },
      { landmark: 'hollow', absent: 'hollow spire missing', dy: 4, dist: 8,
        key: 'hollow', hum: 'hollowHum', max: 0.22,
        engage: 'Audio: Hollow Spire drone engages while held', missing: 'drone did not engage',
        fade: 'Audio: Hollow Spire drone fades when unreadable', stayed: 'drone stayed engaged',
        error: 'Audio: Hollow Spire drone never throws' },
      { landmark: 'lagoon', absent: 'lagoon missing', dy: 1.4, dist: 8,
        key: 'lagoon', hum: 'lagoonHum', max: 0.12,
        engage: 'Audio: Stillwater Lagoon lapping shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Stillwater Lagoon lapping shimmer fades when unreadable', stayed: 'shimmer stayed engaged',
        error: 'Audio: Stillwater Lagoon lapping shimmer never throws' },
      { landmark: 'drift', absent: 'driftstones missing', dy: 2.6, dist: 8,
        key: 'drift', hum: 'driftHum', max: 0.09,
        engage: 'Audio: Driftstones chime shimmer engages', missing: 'shimmer did not engage',
        fade: 'Audio: Driftstones chime shimmer fades when unreadable', stayed: 'shimmer stayed engaged',
        error: 'Audio: Driftstones chime shimmer never throws' },
    ];
    for (const spec of LANDMARK_HUM_SPECS) await verifyLandmarkHum(outside?.[spec.landmark], spec);

    // The Wayside Shelter is a lean-to roadside rest on the eastern shoulder
    // of the road — a derived, never-armed landmark. A regression would be
    // caught by a human walking out to the road — assert the wiring instead.
    const shelter = outside?.shelter;
    if (!shelter) {
      record('World: Wayside Shelter hangs on the roadside', false, 'wayside shelter missing');
    } else {
      record(
        'World: Wayside Shelter hangs on the roadside',
        Boolean(shelter.group?.visible && shelter.group.parent === outside.group)
          && Boolean(shelter.ring && shelter.ring.parent === outside.group && !shelter.ring.visible)
          && shelter.radius >= 2.5,
        `group@(${shelter.x.toFixed(0)}, ${shelter.y.toFixed(1)}, ${shelter.z.toFixed(0)}) r=${shelter.radius.toFixed(1)}`,
      );
    }

    // The Dry Well is a stone-lined surveyor's well in the lee of Mining Camp 04 —
    // a derived, never-armed landmark. A regression would be caught by a human
    // walking out to the camp — assert the wiring instead.
    const well = outside?.well;
    if (!well) {
      record('World: Dry Well hangs at the camp', false, 'dry well missing');
    } else {
      record(
        'World: Dry Well hangs at the camp',
        Boolean(well.group?.visible && well.group.parent === outside.group)
          && Boolean(well.ring && well.ring.parent === outside.group && !well.ring.visible)
          && well.radius >= 2.4,
        `group@(${well.x.toFixed(0)}, ${well.y.toFixed(1)}, ${well.z.toFixed(0)}) r=${well.radius.toFixed(1)}`,
      );
    }

    // The Pale Crag is a leaning pale slab of rock on the eastern shoulder of
    // the road — a derived, never-armed landmark. A regression would be caught
    // by a human walking the road — assert the wiring instead.
    const crag = outside?.crag;
    if (!crag) {
      record('World: Pale Crag hangs on the eastern shoulder', false, 'pale crag missing');
    } else {
      record(
        'World: Pale Crag hangs on the eastern shoulder',
        Boolean(crag.group?.visible && crag.group.parent === outside.group)
          && Boolean(crag.ring && crag.ring.parent === outside.group && !crag.ring.visible)
          && crag.radius >= 2.4,
        `group@(${crag.x.toFixed(0)}, ${crag.y.toFixed(1)}, ${crag.z.toFixed(0)}) r=${crag.radius.toFixed(1)}`,
      );
    }

    // The Amber Cairn is a leaning stack of flat basalt slabs on the eastern
    // shoulder of the road — a derived, never-armed landmark. A regression would
    // be caught by a human walking the road — assert the wiring instead.
    const cairn = outside?.cairn;
    if (!cairn) {
      record('World: Amber Cairn hangs on the eastern shoulder', false, 'amber cairn missing');
    } else {
      record(
        'World: Amber Cairn hangs on the eastern shoulder',
        Boolean(cairn.group?.visible && cairn.group.parent === outside.group)
          && Boolean(cairn.ring && cairn.ring.parent === outside.group && !cairn.ring.visible)
          && cairn.radius >= 2.4,
        `group@(${cairn.x.toFixed(0)}, ${cairn.y.toFixed(1)}, ${cairn.z.toFixed(0)}) r=${cairn.radius.toFixed(1)}`,
      );
    }

    // No mesa may bury a surface landmark or wall off its approach: every
    // mesa's collision footprint keeps an 8 m walkable ring clear around each
    // landmark's dais, and a walker can stand on most of that ring. The
    // interaction checks below teleport straight to each landmark, so without
    // this a mesa spawning on top of one (as one once did on the Gale Horn)
    // would pass CI while the landmark stayed out of reach on foot.
    {
      const APPROACH = 8;
      const mesas = (outside?.blockers || []).filter((b) => b.mesa);
      const buried = [];
      const walledOff = [];
      for (const l of LANDMARK_EXCLUSIONS) {
        for (const b of mesas) {
          const gap = Math.hypot(b.x - l.x, b.z - l.z) - b.r - l.r;
          if (gap < APPROACH) buried.push(`${l.name} ${gap.toFixed(1)}m from mesa@(${b.x.toFixed(0)}, ${b.z.toFixed(0)})`);
        }
        let open = 0;
        const N = 16;
        for (let k = 0; k < N; k++) {
          const a = (k / N) * Math.PI * 2;
          const x = l.x + Math.cos(a) * (l.r + 4), z = l.z + Math.sin(a) * (l.r + 4);
          if (controls.canStandAt(x, groundHeight(x, z), z)) open++;
        }
        if (open < N * 0.75) walledOff.push(`${l.name} ${open}/${N}`);
      }
      record(
        'World: no mesa buries a surface landmark',
        mesas.length > 0 && buried.length === 0,
        buried.length ? buried.join('; ') : `${mesas.length} mesas clear of ${LANDMARK_EXCLUSIONS.length} landmarks`,
      );
      record(
        'World: every surface landmark is approachable on foot',
        walledOff.length === 0,
        walledOff.length ? walledOff.join('; ') : `${LANDMARK_EXCLUSIONS.length} landmarks open`,
      );
    }

    // The Gale Horn is a weather-worn standing horn on the far western
    // plains — a derived, never-armed landmark. A regression would only be
    // caught by a human walking the plains — assert the wiring instead.
    const horn = outside?.horn;
    if (!horn) {
      record('World: Gale Horn hangs on the western plains', false, 'gale horn missing');
    } else {
      record(
        'World: Gale Horn hangs on the western plains',
        Boolean(horn.group?.visible && horn.group.parent === outside.group)
          && Boolean(horn.ring && horn.ring.parent === outside.group && !horn.ring.visible)
          && horn.radius >= 2.4
          && Boolean(horn.lip),
        `group@(${horn.x.toFixed(0)}, ${horn.y.toFixed(1)}, ${horn.z.toFixed(0)}) r=${horn.radius.toFixed(1)}`,
      );
    }

    // The Windharp is the far rim's own instrument — a derived, never-armed
    // landmark. The reeds must bow and glow as the player nears and as the
    // gale sweeps the rim; a regression here would only be caught by a human
    // standing at the rim — assert the wiring and the swell through the real
    // update paths instead.
    const harp = outside?.harp;
    if (!harp) {
      record('World: Windharp hangs on the far northwest rim', false, 'windharp missing');
    } else {
      record(
        'World: Windharp hangs on the far northwest rim',
        Boolean(harp.group?.visible && harp.group.parent === outside.group)
          && Boolean(harp.ring && harp.ring.parent === outside.group && !harp.ring.visible)
          && harp.radius >= 2.4
          && Array.isArray(harp.reeds) && harp.reeds.length === 6
          && harp.reeds.every((r) => r && r.mesh && r.mat && r.mat.emissive),
        `group@(${harp.x.toFixed(0)}, ${harp.y.toFixed(1)}, ${harp.z.toFixed(0)}) r=${harp.radius.toFixed(1)}`,
      );
      record(
        'World: Windharp reeds hold a cool six-note scale',
        harp.reeds.every((r) => Number.isInteger(r.color) && r.color !== 0x000000),
        harp.reeds.map((r) => `#${r.color.toString(16).padStart(6, '0')}`).join(' '),
      );
    }

    // Audio: the Windharp's stacked-reed drone engages through the real
    // sound.update path while the player is near the harp, fades when the
    // harp is quiet, and — the one landmark the wind plays — swells louder
    // when the Gale Horn's gust sweeps the rim.
    const harpAudio = outside?.harp;
    if (!harpAudio) {
      record('Audio: Windharp hum engages', false, 'windharp missing');
      record('Audio: Windharp hum never throws', false, 'windharp missing');
      record('Audio: Windharp swells with the gale', false, 'windharp missing');
    } else try {
      await ensureAudioRunning();
      sound?.update?.({
        zone: 'outdoors',
        camera,
        harp: { x: harpAudio.x, y: harpAudio.y + 2.4, z: harpAudio.z, active: true, dist: 8 },
        spaceMix: 0,
      });
      const after = sound?.harpHum;
      record(
        'Audio: Windharp hum engages',
        Boolean(after && after.gain > 0 && after.gain <= 0.10),
        after ? `gain=${after.gain.toFixed(3)} · dist=${after.dist}` : 'hum did not engage',
      );
      sound?.update?.({
        zone: 'outdoors',
        camera,
        harp: { x: harpAudio.x, y: harpAudio.y + 2.4, z: harpAudio.z, active: false, dist: 8 },
        spaceMix: 0,
      });
      record(
        'Audio: Windharp hum fades when quiet',
        !sound?.harpHum,
        sound?.harpHum ? 'hum stayed engaged' : 'faded out',
      );
      // The gale's own swell: the reeds sing louder as the gust sweeps the rim.
      sound?.update?.({
        zone: 'outdoors',
        camera,
        harp: { x: harpAudio.x, y: harpAudio.y + 2.4, z: harpAudio.z, active: true, dist: 8, swell: 1.5 },
        spaceMix: 0,
      });
      const swelled = sound?.harpHum;
      sound?.update?.({
        zone: 'outdoors',
        camera,
        harp: { x: harpAudio.x, y: harpAudio.y + 2.4, z: harpAudio.z, active: true, dist: 8, swell: 0 },
        spaceMix: 0,
      });
      const calm = sound?.harpHum;
      record(
        'Audio: Windharp swells with the gale',
        Boolean(swelled && calm && swelled.gain > calm.gain * 1.3),
        swelled && calm ? `swelled=${swelled.gain.toFixed(3)} · calm=${calm.gain.toFixed(3)}` : 'no swell gain',
      );
    } catch (err) {
      record('Audio: Windharp hum never throws', false, String(err?.message || err));
    }

    // The Dust Bell is the western plains' own breath — a derived, never-armed
    // landmark. The rim, the tap stone and the exhale motes must exist and
    // behave as built; a regression here would only be caught by a human
    // standing at the basin — assert the wiring and the exhale instead.
    const dustBell = outside?.bell;
    if (!dustBell) {
      record('World: Dust Bell hangs on the western plains', false, 'dust bell missing');
    } else {
      record(
        'World: Dust Bell hangs on the western plains',
        Boolean(dustBell.group?.visible && dustBell.group.parent === outside.group)
          && Boolean(dustBell.ring && dustBell.ring.parent === outside.group && !dustBell.ring.visible)
          && dustBell.radius >= 4.0
          && Boolean(dustBell.tap && dustBell.tap.parent === dustBell.group)
          && Array.isArray(dustBell.motes) && dustBell.motes.length === 14
          && dustBell.motes.every((m) => m && m.visible === false && m.material),
        `group@(${dustBell.x.toFixed(0)}, ${dustBell.y.toFixed(1)}, ${dustBell.z.toFixed(0)}) r=${dustBell.radius.toFixed(1)}`,
      );
    }

    // The Hearth is the frontier's own warmth — a derived, never-armed
    // landmark. The rim, the ember bed, the flame tongues and the stoke-burst
    // embers must exist and behave as built; a regression here would only be
    // caught by a human standing at the ring — assert the wiring instead.
    const hearth = outside?.hearth;
    if (!hearth) {
      record('World: Hearth hangs on the western plains', false, 'hearth missing');
    } else {
      record(
        'World: Hearth hangs on the western plains',
        Boolean(hearth.group?.visible && hearth.group.parent === outside.group)
          && Boolean(hearth.ring && hearth.ring.parent === outside.group && !hearth.ring.visible)
          && hearth.radius >= 2.2
          && Boolean(hearth.bowl && hearth.bowl.parent === hearth.group)
          && Array.isArray(hearth.tongues) && hearth.tongues.length === 3
          && Array.isArray(hearth.motes) && hearth.motes.length === 12
          && hearth.motes.every((m) => m && m.visible === false && m.material),
        `group@(${hearth.x.toFixed(0)}, ${hearth.y.toFixed(1)}, ${hearth.z.toFixed(0)}) r=${hearth.radius.toFixed(1)}`,
      );
    }

    // The Sunstalk is the frontier's own living thing — a derived, never-armed
    // landmark. The stalk, the seven petals, the bloom heart and the pinch-burst
    // pollen must exist and behave as built; a regression here would only be
    // caught by a human standing at the bloom — assert the wiring instead.
    const sunstalk = outside?.sunstalk;
    if (!sunstalk) {
      record('World: Sunstalk hangs on the western plains', false, 'sunstalk missing');
    } else {
      record(
        'World: Sunstalk hangs on the western plains',
        Boolean(sunstalk.group?.visible && sunstalk.group.parent === outside.group)
          && Boolean(sunstalk.ring && sunstalk.ring.parent === outside.group && !sunstalk.ring.visible)
          && sunstalk.radius >= 2.2
          && Boolean(sunstalk.stalk && sunstalk.stalk.parent === sunstalk.group)
          && Boolean(sunstalk.bloom && sunstalk.bloom.parent === sunstalk.group)
          && Array.isArray(sunstalk.petals) && sunstalk.petals.length === 7
          && sunstalk.petals.every((p) => p && p.parent)
          && Array.isArray(sunstalk.motes) && sunstalk.motes.length === 12
          && sunstalk.motes.every((m) => m && m.visible === false && m.material),
        `group@(${sunstalk.x.toFixed(0)}, ${sunstalk.y.toFixed(1)}, ${sunstalk.z.toFixed(0)}) r=${sunstalk.radius.toFixed(1)}`,
      );
    }

    // The Survey Kite is the frontier's own flying thing — a derived, never-armed
    // landmark. The mast, the canopy, the strap and the five-link tail must
    // exist and behave as built; a regression here would only be caught by a
    // human standing beside it — assert the wiring instead.
    const kite = outside?.kite;
    if (!kite) {
      record('World: Survey Kite hangs on the western plains', false, 'kite missing');
    } else {
      record(
        'World: Survey Kite hangs on the western plains',
        Boolean(kite.group?.visible && kite.group.parent === outside.group)
          && Boolean(kite.ring && kite.ring.parent === outside.group && !kite.ring.visible)
          && kite.radius >= 2.2
          && Boolean(kite.mast && kite.mast.parent === kite.group)
          && Boolean(kite.canopy && kite.canopyGroup?.parent === kite.group)
          && Boolean(kite.canopy?.parent === kite.canopyGroup)
          && Boolean(kite.halo && kite.halo.parent === kite.group)
          && Array.isArray(kite.tail) && kite.tail.length === 5
          && kite.tail.every((t) => t && t.group && t.link && t.mat),
        `group@(${kite.x.toFixed(0)}, ${kite.y.toFixed(1)}, ${kite.z.toFixed(0)}) r=${kite.radius.toFixed(1)}`,
      );
    }

    // Audio: the Survey Kite's soft rising whistle engages through the real
    // sound.update path while the player is near the mast and fades when it
    // is quiet — the same contract as the hearth and the bell.
    const kiteAudio = outside?.kite;
    if (!kiteAudio) {
      record('Audio: Survey Kite whistle engages', false, 'kite missing');
      record('Audio: Survey Kite whistle never throws', false, 'kite missing');
    } else try {
      await ensureAudioRunning();
      sound?.update?.({
        zone: 'outdoors',
        camera,
        kite: { x: kiteAudio.x, y: kiteAudio.y + 4.62, z: kiteAudio.z, active: true, dist: 8, swell: 0 },
        spaceMix: 0,
      });
      const after = sound?.kiteHum;
      record(
        'Audio: Survey Kite whistle engages',
        Boolean(after && after.gain > 0 && after.gain <= 0.075),
        after ? `gain=${after.gain.toFixed(3)} · dist=${after.dist}` : 'whistle did not engage',
      );
      sound?.update?.({
        zone: 'outdoors',
        camera,
        kite: { x: kiteAudio.x, y: kiteAudio.y + 4.62, z: kiteAudio.z, active: false, dist: 8, swell: 0 },
        spaceMix: 0,
      });
      record(
        'Audio: Survey Kite whistle fades when quiet',
        !sound?.kiteHum,
        sound?.kiteHum ? 'whistle stayed engaged' : 'faded out',
      );
    } catch (err) {
      record('Audio: Survey Kite whistle never throws', false, String(err?.message || err));
    }

    // The Starwell is the frontier's own sky — a derived, never-armed
    // landmark. The basin hull, the rim, the quartz prisms, the sky pool
    // and the rim veil must exist and behave as built; a regression here
    // would only be caught by a human looking into the well — assert the
    // wiring instead.
    const starwell = outside?.starwell;
    if (!starwell) {
      record('World: Starwell hangs on the western plains', false, 'starwell missing');
    } else {
      record(
        'World: Starwell hangs on the western plains',
        Boolean(starwell.group?.visible && starwell.group.parent === outside.group)
          && Boolean(starwell.ring && starwell.ring.parent === outside.group && !starwell.ring.visible)
          && starwell.radius >= 2.2
          && Boolean(starwell.shaft && starwell.shaft.parent === starwell.group)
          && Boolean(starwell.sky && starwell.sky.parent === starwell.group)
          && Array.isArray(starwell.stars) && starwell.stars.length >= 20
          && starwell.stars.every((s) => s && s.sprite && s.mat)
          && Boolean(starwell.rim && starwell.rim.parent === starwell.group)
          && Boolean(starwell.rimVeil && starwell.rimVeil.parent === starwell.group)
          && Array.isArray(starwell.prisms) && starwell.prisms.length === 7
          && starwell.prisms.every((p) => p && p.mesh && p.mat)
          && Array.isArray(starwell.motes) && starwell.motes.length === 10,
        `group@(${starwell.x.toFixed(0)}, ${starwell.y.toFixed(1)}, ${starwell.z.toFixed(0)}) r=${starwell.radius.toFixed(1)}`,
      );
    }

    // The Hourglass is the frontier's own measure of the hours — a derived,
    // never-armed instrument. The double glass bulbs, the bronze collar, the
    // sand chambers, the stream, the halo and the rim veil must exist and
    // behave as built; a regression here would only be caught by a human
    // looking at the glass — assert the wiring instead.
    const hourglass = outside?.hourglass;
    if (!hourglass) {
      record('World: Hourglass hangs on the western plains', false, 'hourglass missing');
    } else {
      record(
        'World: Hourglass hangs on the western plains',
        Boolean(hourglass.group?.visible && hourglass.group.parent === outside.group)
          && Boolean(hourglass.ring && hourglass.ring.parent === outside.group && !hourglass.ring.visible)
          && hourglass.radius >= 2.2
          && Boolean(hourglass.lowerBulb && hourglass.lowerBulb.parent === hourglass.group)
          && Boolean(hourglass.upperBulb && hourglass.upperBulb.parent === hourglass.group)
          && Boolean(hourglass.waist && hourglass.waist.parent === hourglass.group)
          && Boolean(hourglass.collar && hourglass.collar.parent === hourglass.group)
          && Boolean(hourglass.sandLower && hourglass.sandLower.parent === hourglass.group)
          && Boolean(hourglass.sandUpper && hourglass.sandUpper.parent === hourglass.group)
          && Boolean(hourglass.stream && hourglass.stream.parent === hourglass.group)
          && Boolean(hourglass.halo && hourglass.halo.parent === hourglass.group)
          && Boolean(hourglass.rimVeil && hourglass.rimVeil.parent === hourglass.group)
          && Array.isArray(hourglass.motes) && hourglass.motes.length === 10,
        `group@(${hourglass.x.toFixed(0)}, ${hourglass.y.toFixed(1)}, ${hourglass.z.toFixed(0)}) r=${hourglass.radius.toFixed(1)}`,
      );
    }

    // The Sage Tree is the frontier's one living thing — a derived, never-armed
    // landmark. The trunk, the crown blobs, the halo and the rim veil must
    // exist and behave as built; a regression here would only be caught by a
    // human looking at the canopy — assert the wiring instead.
    const sagetree = outside?.sagetree;
    if (!sagetree) {
      record('World: Sage Tree hangs on the western plains', false, 'sagetree missing');
    } else {
      record(
        'World: Sage Tree hangs on the western plains',
        Boolean(sagetree.group?.visible && sagetree.group.parent === outside.group)
          && Boolean(sagetree.ring && sagetree.ring.parent === outside.group && !sagetree.ring.visible)
          && sagetree.radius >= 3.0
          && Boolean(sagetree.trunk && sagetree.trunk.parent === sagetree.group)
          && Boolean(sagetree.canopy && sagetree.canopy.parent === sagetree.group)
          && Array.isArray(sagetree.blobs) && sagetree.blobs.length === 7
          && sagetree.blobs.every((b) => b && b.parent === sagetree.canopy)
          && Boolean(sagetree.halo && sagetree.halo.parent === sagetree.group)
          && Boolean(sagetree.rimVeil && sagetree.rimVeil.parent === sagetree.group)
          && Array.isArray(sagetree.motes) && sagetree.motes.length === 12,
        `group@(${sagetree.x.toFixed(0)}, ${sagetree.y.toFixed(1)}, ${sagetree.z.toFixed(0)}) r=${sagetree.radius.toFixed(1)}`,
      );
    }

    // The Glowcap Ring is the frontier's own night-light — a derived,
    // never-armed landmark. The stump, the eight caps, the halo and the rim
    // veil must exist and behave as built; a regression here would only be
    // caught by a human looking at the ring — assert the wiring instead.
    const glowcap = outside?.glowcap;
    if (!glowcap) {
      record('World: Glowcap Ring hangs on the western plains', false, 'glowcap missing');
    } else {
      record(
        'World: Glowcap Ring hangs on the western plains',
        Boolean(glowcap.group?.visible && glowcap.group.parent === outside.group)
          && Boolean(glowcap.ring && glowcap.ring.parent === outside.group && !glowcap.ring.visible)
          && glowcap.radius >= 2.4
          && Boolean(glowcap.stump && glowcap.stump.parent === glowcap.group)
          && Array.isArray(glowcap.caps) && glowcap.caps.length === 8
          && glowcap.caps.every((c) => c && c.parent === glowcap.group)
          && Array.isArray(glowcap.capsMats) && glowcap.capsMats.length === 8
          && glowcap.capsMats.every((m) => m && typeof m.emissive?.setHex === 'function')
          && Boolean(glowcap.halo && glowcap.halo.parent === glowcap.group)
          && Boolean(glowcap.rimVeil && glowcap.rimVeil.parent === glowcap.group)
          && Array.isArray(glowcap.motes) && glowcap.motes.length === 12,
        `group@(${glowcap.x.toFixed(0)}, ${glowcap.y.toFixed(1)}, ${glowcap.z.toFixed(0)}) r=${glowcap.radius.toFixed(1)}`,
      );
    }

    // The Moth Roost is the frontier's airborne keeper of the night — a
    // derived, never-armed landmark. The post, the head, the moths, the halo
    // and the rim veil must exist and behave as built; a regression here
    // would only be caught by a human looking at the roost — assert it instead.
    const roost = outside?.roost;
    if (!roost) {
      record('World: Moth Roost hangs on the western plains', false, 'roost missing');
    } else {
      record(
        'World: Moth Roost hangs on the western plains',
        Boolean(roost.group?.visible && roost.group.parent === outside.group)
          && Boolean(roost.ring && roost.ring.parent === outside.group && !roost.ring.visible)
          && roost.radius >= 2.4
          && Boolean(roost.post && roost.post.parent === roost.group)
          && Boolean(roost.head && roost.head.parent === roost.group)
          && Array.isArray(roost.moths) && roost.moths.length === 8
          && roost.moths.every((m) => m && m.parent === roost.group)
          && Boolean(roost.halo && roost.halo.parent === roost.group)
          && Boolean(roost.rimVeil && roost.rimVeil.parent === roost.group),
        `group@(${roost.x.toFixed(0)}, ${roost.y.toFixed(1)}, ${roost.z.toFixed(0)}) r=${roost.radius.toFixed(1)}`,
      );
    }

    // The Compass is the far west's own way home — a derived, never-armed
    // landmark. The granite post, the brass head, the needle, the halo and
    // the rim veil must exist and behave as built; a regression here would
    // only be caught by a human looking at the needle — assert it instead.
    const compass = outside?.compass;
    if (!compass) {
      record('World: Compass hangs on the western rim', false, 'compass missing');
    } else {
      record(
        'World: Compass hangs on the western rim',
        Boolean(compass.group?.visible && compass.group.parent === outside.group)
          && Boolean(compass.ring && compass.ring.parent === outside.group && !compass.ring.visible)
          && compass.radius >= 2.4
          && Boolean(compass.post && compass.post.parent === compass.group)
          && Boolean(compass.collar && compass.collar.parent === compass.group)
          && Boolean(compass.head && compass.head.parent === compass.group)
          && Boolean(compass.needle && compass.needle.parent === compass.group)
          && Array.isArray(compass.needle.children) && compass.needle.children.length === 2
          && Boolean(compass.halo && compass.halo.parent === compass.group)
          && Boolean(compass.rimVeil && compass.rimVeil.parent === compass.group),
        `group@(${compass.x.toFixed(0)}, ${compass.y.toFixed(1)}, ${compass.z.toFixed(0)}) r=${compass.radius.toFixed(1)}`,
      );
    }

    // The Orrery — the frontier's own small sky. The granite pillar, the brass
    // head, the sun bead, the three arms and the rim veil must exist and
    // behave as built; a regression here would only be caught by a human
    // looking at the planets — assert it instead.
    const orrery = outside?.orrery;
    if (!orrery) {
      record('World: Orrery hangs on the western plains', false, 'orrery missing');
    } else {
      record(
        'World: Orrery hangs on the western plains',
        Boolean(orrery.group?.visible && orrery.group.parent === outside.group)
          && Boolean(orrery.ring && orrery.ring.parent === outside.group && !orrery.ring.visible)
          && orrery.radius >= 2.4
          && Boolean(orrery.post && orrery.post.parent === orrery.group)
          && Boolean(orrery.collar && orrery.collar.parent === orrery.group)
          && Boolean(orrery.head && orrery.head.parent === orrery.group)
          && Boolean(orrery.sun && orrery.sun.parent === orrery.group)
          && Array.isArray(orrery.arms) && orrery.arms.length === 3
          && orrery.arms.every((a) => a && a.parent === orrery.group)
          && orrery.arms.every((a) => Array.isArray(a.children) && a.children.length === 2)
          && Boolean(orrery.halo && orrery.halo.parent === orrery.group)
          && Boolean(orrery.rimVeil && orrery.rimVeil.parent === orrery.group),
        `group@(${orrery.x.toFixed(0)}, ${orrery.y.toFixed(1)}, ${orrery.z.toFixed(0)}) r=${orrery.radius.toFixed(1)}`,
      );
    }

    // The Lantern Post — the frontier's own night lamp. The granite post, the
    // brass collar, the cage, the cap, the halo and the rim veil must exist
    // and behave as built; a regression here would only be caught by a human
    // watching the lamp burn — assert it instead.
    const lantern = outside?.lanternpost;
    if (!lantern) {
      record('World: Lantern Post hangs on the far western rim', false, 'lantern post missing');
    } else {
      record(
        'World: Lantern Post hangs on the far western rim',
        Boolean(lantern.group?.visible && lantern.group.parent === outside.group)
          && Boolean(lantern.ring && lantern.ring.parent === outside.group && !lantern.ring.visible)
          && lantern.radius >= 2.4
          && Boolean(lantern.post && lantern.post.parent === lantern.group)
          && Boolean(lantern.collar && lantern.collar.parent === lantern.group)
          && Boolean(lantern.base && lantern.base.parent === lantern.group)
          && Boolean(lantern.cage && lantern.cage.parent === lantern.group)
          && Boolean(lantern.cap && lantern.cap.parent === lantern.group)
          && Boolean(lantern.finial && lantern.finial.parent === lantern.group)
          && Boolean(lantern.halo && lantern.halo.parent === lantern.group)
          && Boolean(lantern.rimVeil && lantern.rimVeil.parent === lantern.group),
        `group@(${lantern.x.toFixed(0)}, ${lantern.y.toFixed(1)}, ${lantern.z.toFixed(0)}) r=${lantern.radius.toFixed(1)}`,
      );
    }

    // The Chime Tree — a derived, never-armed landmark, read-once. A regression
    // here would only be caught by a human watching the chimes swing — assert
    // the wiring instead.
    const chimetree = outside?.chimetree;
    if (!chimetree) {
      record('World: Chime Tree hangs on the far open western plains', false, 'chime tree missing');
    } else {
      record(
        'World: Chime Tree hangs on the far open western plains',
        Boolean(chimetree.group?.visible && chimetree.group.parent === outside.group)
          && Boolean(chimetree.ring && chimetree.ring.parent === outside.group && !chimetree.ring.visible)
          && chimetree.radius >= 2.4
          && Boolean(chimetree.trunk && chimetree.trunk.parent === chimetree.group)
          && Boolean(chimetree.collar && chimetree.collar.parent === chimetree.group)
          && Boolean(chimetree.crown && chimetree.crown.parent === chimetree.group)
          && Array.isArray(chimetree.chimes) && chimetree.chimes.length === 7
          && chimetree.chimes.every((cp) => cp.pivot && cp.pivot.parent === chimetree.crown)
          && Boolean(chimetree.halo && chimetree.halo.parent === chimetree.group)
          && Boolean(chimetree.rimVeil && chimetree.rimVeil.parent === chimetree.group),
        `group@(${chimetree.x.toFixed(0)}, ${chimetree.y.toFixed(1)}, ${chimetree.z.toFixed(0)}) r=${chimetree.radius.toFixed(1)}`,
      );
    }

    // The Fossil Ribcage — a derived, never-armed deep-time landmark. A
    // regression would only be caught by a human staring at the rim — assert
    // the wiring instead.
    const ribcage = outside?.ribcage;
    if (!ribcage) {
      record('World: Fossil Ribcage hangs on the far western rim', false, 'fossil ribcage missing');
    } else {
      record(
        'World: Fossil Ribcage hangs on the far western rim',
        Boolean(ribcage.group?.visible && ribcage.group.parent === outside.group)
          && Boolean(ribcage.ring && ribcage.ring.parent === outside.group && !ribcage.ring.visible)
          && ribcage.radius >= 3.0
          && Boolean(ribcage.spine && ribcage.spine.parent === ribcage.group)
          && Boolean(ribcage.spineMat?.isMaterial)
          && Array.isArray(ribcage.ribs) && ribcage.ribs.length === 7
          && ribcage.ribs.every((r) => r.mesh && r.mesh.parent === ribcage.group && r.mat?.isMaterial)
          && Boolean(ribcage.halo && ribcage.halo.parent === ribcage.group)
          && Boolean(ribcage.rimVeil && ribcage.rimVeil.parent === ribcage.group),
        `group@(${ribcage.x.toFixed(0)}, ${ribcage.y.toFixed(1)}, ${ribcage.z.toFixed(0)}) r=${ribcage.radius.toFixed(1)}`,
      );
    }

    // The Sundial — the third instrument on the Signal Ridge, a derived,
    // never-armed landmark. A regression here would only be caught by a human
    // staring at the ridge — assert the wiring instead.
    const dial = outside?.dial;
    if (!dial) {
      record('World: Sundial hangs on the Signal Ridge', false, 'sundial missing');
    } else {
      record(
        'World: Sundial hangs on the Signal Ridge',
        Boolean(dial.group?.visible && dial.group.parent === outside.group)
          && Boolean(dial.ring && dial.ring.parent === outside.group && !dial.ring.visible)
          && dial.radius >= 2.4
          && Boolean(dial.gnomon && dial.gnomon.parent === dial.group)
          && Boolean(dial.shadow?.parent === dial.gnomon),
        `group@(${dial.x.toFixed(0)}, ${dial.y.toFixed(1)}, ${dial.z.toFixed(0)}) r=${dial.radius.toFixed(1)}`,
      );
    }

    // Reset codex, missions, finale, toys and life-support state through the
    // real New-Expedition path (the same one the menu and "Reset All" call).
    if (typeof resetExpedition === 'function') resetExpedition();
    else {
      codex.reset();
      missions?.reset();
      finale?.reset();
      sound?.setFinale?.(false);
      starship?.setHarmonicDawn(false);
    }
    goTo('bay');
    await waitFadeClear();

    // Verify HUD layout has zero bounding-box overlaps on desktop viewport
    const hudOverlapCheck = () => {
      const ids = ['missionCard', 'hint', 'compass', 'keys', 'hud'];
      const rects = [];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el || el.hidden) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) rects.push({ id, r });
      }
      const clashes = [];
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i].r, b = rects[j].r;
          const overlap = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          if (overlap) clashes.push(`${rects[i].id}↔${rects[j].id}`);
        }
      }
      return clashes;
    };
    const bayClashes = hudOverlapCheck();
    record('UI: zero HUD overlaps in Bay', bayClashes.length === 0, bayClashes.length ? bayClashes.join(', ') : 'clean layout');

    // Verify Mission Help modal renders contextual next-goal hints cleanly
    ui.toggleHelp(true);
    await nextFrame();
    record('UI: Mission Help modal renders next-goal hint', !ui.helpModal.hidden && ui.helpBody.innerHTML.includes('NEXT GOAL'), 'contextual hints active');
    ui.toggleHelp(false);
    await nextFrame();

    // Keyboard access (#164): without pointer lock Tab is native focus
    // navigation and never toggles the Codex; K toggles it, Escape closes it.
    {
      const key = (code) => {
        const ev = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true });
        document.body.dispatchEvent(ev);
        return ev.defaultPrevented;
      };
      const isOpen = () => !ui.codexModal.hidden;
      const tabClosedPrevented = key('Tab');
      const tabClosedOpen = isOpen();
      key('KeyK');
      const kOpens = isOpen();
      const tabOpenPrevented = key('Tab');
      const tabKeepsOpen = isOpen();
      key('KeyK');
      const kCloses = !isOpen();
      key('KeyK');
      key('Escape');
      const escCloses = !isOpen();
      record(
        'UI: Tab navigates focus, K toggles the Codex, Escape closes it',
        !document.pointerLockElement && !tabClosedPrevented && !tabClosedOpen && kOpens
          && !tabOpenPrevented && tabKeepsOpen && kCloses && escCloses,
        `tabPrevented=${tabClosedPrevented}/${tabOpenPrevented} tabOpened=${tabClosedOpen} k=${kOpens}/${kCloses} tabKeeps=${tabKeepsOpen} esc=${escCloses}`,
      );
      if (isOpen()) ui.toggleCodex(false);
      await nextFrame();
    }

    // Test Grav-Orb toy in Kestrel Bay (launch + goal scoring!)
    const bayOrb = orbs?.orbs.find((o) => o.id === 'orb-bay');
    if (bayOrb) {
      orbs.resetOrb('orb-bay');
      simStep(0.05);
      await walkRoute('Walk: Bay -> Grav-Orb toy', [[bayOrb.home.x + 1.5, bayOrb.home.z + 1.2]], { expectZone: 'bay', tol: 0.7 });
      await interactWith('orb-bay', { verify: () => bayOrb.vel.length() > 3 || 'orb did not launch' });
      // Aim a clean shot into the floating holo-hoop to verify goal scoring
      bayOrb.group.position.copy(bayOrb.hoop).add(new THREE.Vector3(0.4, 0, 0.4));
      bayOrb.vel.set(-4.5, 0.6, -4.5);
      for (let i = 0; i < 8; i++) simStep(0.03);
      record('Toy: Grav-Orb scores through holo-hoop', codex.orbBest >= 1 && codex.milestones.has('orb'), `best=${codex.orbBest}`);
      record('Toy: Grav-Orb streak recorded for a scored hoop', codex.orbBestStreak >= 1 && bayOrb.streak >= 1, `streak=${bayOrb.streak} best=${codex.orbBestStreak}`);

      // Chain two more goals (scoreCooldown bypassed, the same way the circuit
      // test zeroes the gate cooldown) so the streak reaches 3 — the threshold
      // where the quick goalScore arpeggio is replaced by the distinct streak cascade.
      const streakSpy = [];
      let pristineStreak = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const origStreak = sound.play;
          sound.play = (name, opts) => { streakSpy.push(typeof name === 'string' ? name : String(name)); return origStreak.call(sound, name, opts); };
          pristineStreak = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        const bayScoreBefore = codex.orbScore;
        for (let goal = 0; goal < 2; goal++) {
          bayOrb.scoreCooldown = 0;
          bayOrb.calmT = 0;
          bayOrb.group.position.copy(bayOrb.hoop).add(new THREE.Vector3(0.4, 0, 0.4));
          bayOrb.vel.set(-4.5, 0.6, -4.5);
          for (let i = 0; i < 8; i++) simStep(0.03);
        }
        record(
          'Toy: Grav-Orb chains a 3-goal streak',
          bayOrb.streak >= 3 && codex.orbBestStreak >= 3 && codex.orbScore >= bayScoreBefore + 2,
          `streak=${bayOrb.streak} best=${codex.orbBestStreak}`,
        );
        record(
          'Audio: streak cascade fanfare fires on the 3-goal streak',
          streakSpy.includes('streak'),
          streakSpy.includes('streak') ? '' : `played=[${streakSpy.join(', ')}]`,
        );
        record(
          'Audio: record-breaking plain goal keeps the orbBest fanfare',
          streakSpy.includes('orbBest') && streakSpy.filter((n) => n === 'streak').length === 1,
          streakSpy.includes('orbBest') ? '' : `played=[${streakSpy.join(', ')}]`,
        );
      } finally {
        if (pristineStreak) delete sound.play;
      }

      // Let the orb settle for long enough that the streak lapses and the counter resets.
      bayOrb.vel.set(0, 0, 0);
      for (let i = 0; i < 160; i++) simStep(0.05);
      record('Toy: Grav-Orb streak lapses once the orb settles', bayOrb.streak === 0, `streak after settling=${bayOrb.streak}`);

      // Escalate to a Dynasty: chain six goals (test zeroes the gate cooldown, the
      // same way the 3-goal streak test does) so the streak reaches 6 — the threshold
      // where the quick streak cascade is replaced by the distinct dynasty fanfare.
      const dynastySpy = [];
      let pristineDynasty = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const origPlay = sound.play;
          sound.play = (name, opts) => { dynastySpy.push(typeof name === 'string' ? name : String(name)); return origPlay.call(sound, name, opts); };
          pristineDynasty = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        for (let goal = 0; goal < 6; goal++) {
          bayOrb.scoreCooldown = 0;
          bayOrb.calmT = 0;
          bayOrb.group.position.copy(bayOrb.hoop).add(new THREE.Vector3(0.4, 0, 0.4));
          bayOrb.vel.set(-4.5, 0.6, -4.5);
          for (let i = 0; i < 8; i++) simStep(0.03);
        }
        record(
          'Toy: Grav-Orb chains a 6-goal streak to the dynasty threshold',
          bayOrb.streak >= 6 && codex.orbBestStreak >= 6,
          `streak=${bayOrb.streak} best=${codex.orbBestStreak}`,
        );
        record(
          'Audio: dynasty fanfare fires on the 6-goal streak',
          dynastySpy.includes('dynasty'),
          dynastySpy.includes('dynasty') ? '' : `played=[${dynastySpy.join(', ')}]`,
        );
        record(
          'Audio: plain record goal (orbBest) before the cascade and the dynasty',
          dynastySpy.filter((n) => n === 'orbBest').length === 1
            && dynastySpy.filter((n) => n === 'streak').length === 3
            && dynastySpy.filter((n) => n === 'dynasty').length === 1,
          `played=[${dynastySpy.join(', ')}]`,
        );
      } finally {
        if (pristineDynasty) delete sound.play;
      }

      // Leave the orb settled and calm for the rest of the run — the following
      // walk section traverses the same bay. The settle lapses the streak, which
      // opens the golden bonus window for the next goal.
      bayOrb.vel.set(0, 0, 0);
      for (let i = 0; i < 160; i++) simStep(0.05);

      // Golden bonus window: the broken chain opened a 12 s golden window on
      // the hoop. The next goal through it scores triple points and earns the
      // distinct solar fanfare — and the window closes afterward.
      const goldenSpy = [];
      let pristineGolden = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const origGolden = sound.play;
          sound.play = (name, opts) => { goldenSpy.push(typeof name === 'string' ? name : String(name)); return origGolden.call(sound, name, opts); };
          pristineGolden = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        const goldenBefore = codex.goldenGoals;
        const goldenScoreBefore = codex.orbScore;
        record('Toy: Golden bonus window opens after a broken streak', bayOrb.goldenT > 0, `goldenT=${bayOrb.goldenT.toFixed(2)}`);
        bayOrb.scoreCooldown = 0;
        bayOrb.calmT = 0;
        bayOrb.group.position.copy(bayOrb.hoop).add(new THREE.Vector3(0.4, 0, 0.4));
        bayOrb.vel.set(-4.5, 0.6, -4.5);
        for (let i = 0; i < 8; i++) simStep(0.03);
        record(
          'Toy: a golden goal scores triple points',
          codex.goldenGoals === goldenBefore + 1 && codex.orbScore >= goldenScoreBefore + 3,
          `golden=${codex.goldenGoals} score=${codex.orbScore} (before ${goldenScoreBefore})`,
        );
        record(
          'Audio: golden bonus fanfare fires on a golden goal',
          goldenSpy.includes('solar'),
          goldenSpy.includes('solar') ? '' : `played=[${goldenSpy.join(', ')}]`,
        );
        record('Toy: golden window closes after a golden goal', bayOrb.goldenT === 0, `goldenT=${bayOrb.goldenT}`);
      } finally {
        if (pristineGolden) delete sound.play;
      }

      // Leave the orb settled and calm for the walk section. Keep the bonus
      // window closed — the settle would otherwise open a fresh one.
      bayOrb.streak = 0;
      bayOrb.vel.set(0, 0, 0);
      for (let i = 0; i < 160; i++) simStep(0.05);
    } else {
      record('Toy: Bay Grav-Orb present', false, 'bayOrb missing from speedrun context');
    }

    // =========================================================================
    // 0.9 THE OPENING: the cryo vault, its breaker, and the lift up to the bay
    // =========================================================================
    const passTime = (sec, done) => { for (let t = 0; t < sec && !done(); t += 0.05) simStep(0.05); return done(); };
    intro.start();
    simStep(0.02);
    controls.standUp();
    record(
      'Opening: wakes shut in a pod, in a dark vault',
      controls.mode === 'sit' && !vault.power && vault.level(controls.pos) === 1 && !document.getElementById('wake').hidden,
      `mode=${controls.mode} · power=${vault.power} · level=${vault.level(controls.pos)}`,
    );
    intro.hurry();
    passTime(14, () => intro.stage === 'wipe');
    // With a mouse the hand goes where the eyes do: look back and forth across the ice.
    for (let i = 0; i < 200 && intro.stage === 'wipe'; i++) {
      controls.sitState.lookYaw = Math.sin(i * 0.3) * 0.6;
      controls.sitState.lookPitch = 0.3 - (i % 60) * 0.01;
      simStep(0.03);
    }
    record('Opening: wiping the glass clears it', intro.stage === 'ready' && vault.frost.cleared > 0.3, `stage=${intro.stage} · ${(vault.frost.cleared * 100).toFixed(0)}% clear`);
    passTime(1, () => false);
    const wakePrompt = intro.prompt()?.action;
    intro.use();
    record(
      'Opening: the pod lets the surveyor out',
      wakePrompt === 'OPEN' && passTime(8, () => controls.mode === 'walk') && vault.pods[0].open,
      `prompt=${wakePrompt} · mode=${controls.mode}`,
    );
    await walkRoute('Walk: Cryo pod -> Main breaker', [[VAULT.x, VAULT.z - 1.1]], { expectZone: 'cryo' });
    const light = () => vault.lamps.reduce((sum, l) => sum + l.intensity, 0), gloom = light();
    await interactWith('vaultBreaker', { expectCue: 'breaker', verify: () => vault.power || 'still dark' });
    passTime(2.2, () => false);
    record('Opening: the vault is dark until the breaker is thrown', gloom < 30 && light() > 55, `light ${gloom.toFixed(0)} -> ${light().toFixed(0)}`);
    await walkRoute('Walk: Main breaker -> Lift', [[LIFT.x, LIFT.z]], { expectZone: 'cryo' });
    record(
      'Opening: the lift carries the surveyor up into the bay',
      passTime(45, () => !intro.running) && controls.pos.y === 0 && controls.grounded && !controls.confined && !vault.group.visible,
      `stage=${intro.stage || 'over'} · y=${controls.pos.y.toFixed(2)}`,
    );

    // Once more for whoever leaves the ice alone and won't wait to be told to ride.
    intro.start();
    intro.hurry();
    record('Opening: the ice melts if nobody wipes it', passTime(45, () => intro.prompt()?.action === 'OPEN'), `stage=${intro.stage} · ${(vault.frost.cleared * 100).toFixed(0)}% clear`);
    intro.use();
    passTime(8, () => controls.mode === 'walk');
    await walkRoute('Walk: Cryo pod -> Lift', [[LIFT.x, LIFT.z]], { expectZone: 'cryo' });
    intro.power();
    simStep(0.05);
    const blackout = actionFor(), lit = passTime(5, () => actionFor()?.label === 'LIFT');
    actionFor()?.run();
    let top = vault.y, fell = false;
    const up = passTime(20, () => { fell ||= vault.y < top; top = vault.y; return !intro.running; });
    record('Opening: the lift goes up once when asked early', !blackout && lit && up && !fell && controls.pos.y === 0, `blackout=${blackout?.label ?? 'no prompt'} · lit=${lit} · up=${up} · fell=${fell} · y=${controls.pos.y.toFixed(2)}`);

    // Back down for a look at the others, who sleep until the finale.
    await walkRoute('Walk: off the lift and back on', [[0, 2.6], [LIFT.x, LIFT.z]], { expectZone: 'bay' });
    const liftPrompt = actionFor()?.label;
    rideLift();
    record(
      'Lift: rides down to the cryo vault',
      liftPrompt === 'LIFT' && passTime(14, () => !vault.riding && vault.below) && Math.abs(controls.pos.y - VAULT.y) < 0.01,
      `prompt=${liftPrompt} · y=${controls.pos.y.toFixed(2)}`,
    );
    for (const pod of vault.pods.filter((p) => p.who)) {
      const a = (pod.i * Math.PI * 2) / 5;
      await walkRoute(`Walk: Lift -> Berth of ${pod.who.name}`, [[LIFT.x, LIFT.z], [VAULT.x + Math.sin(a) * 2.6, VAULT.z + Math.cos(a) * 2.6]], { expectZone: 'cryo' });
      await interactWith(`berth-${pod.who.id}`, { expectCue: 'heartbeat' });
    }
    await walkRoute('Walk: Cryo vault -> Lift', [[LIFT.x, LIFT.z]], { expectZone: 'cryo' });
    rideLift();
    record('Lift: rides back up to the bay', passTime(14, () => !vault.riding && !vault.below) && controls.pos.y === 0, `y=${controls.pos.y.toFixed(2)}`);

    // =========================================================================
    // 1. KESTREL OUTPOST (SURFACE) — WALKING & INTERACTIONS
    // =========================================================================
    const hw = ROOM.W / 2;
    const hd = ROOM.D / 2;
    const hallZ = (DOOR.z0 + DOOR.z1) / 2;
    const airX = (AIRLOCK.x0 + AIRLOCK.x1) / 2;

    // Observation Bay interactables
    await walkRoute('Walk: Bay start -> Sealed Bulkhead', [[0, hd - 1.1]], { expectZone: 'bay' });
    await interactWith('bayHatch');

    await walkRoute('Walk: Bay -> Sky Run Arcade Cabinet', [[5.4, hd - 1.8]], { expectZone: 'bay' });
    await interactWith('bayArcade', {
      verify: () => (ctx.skyRun?.inStation && ctx.skyRun.mode === 'select' && codex.milestones.has('arcade')) || 'bay arcade did not launch Sky Run',
    });
    const flightEl = document.getElementById('flight');
    record(
      'Arcade: opens inside diegetic console without expedition pause menu',
      Boolean(!document.getElementById('pauseMenu') || document.getElementById('pauseMenu').hidden)
        && document.body.classList.contains('arcade-station')
        && Boolean(flightEl?.classList.contains('station-console'))
        && !document.getElementById('arcadeConsoleBar')?.hidden,
    );
    document.querySelector('#courses .course-card')?.click();
    record(
      'Arcade: clicking a course card inside console launches Sky Run flight',
      ctx.skyRun?.mode === 'race' && Boolean(flightEl?.classList.contains('in-race')),
    );
    ctx.skyRun?.pause?.();
    document.getElementById('resumeRun')?.click();
    record(
      'Arcade: pausing and resuming returns to active Sky Run flight',
      ctx.skyRun?.mode === 'race',
    );
    ctx.skyRun?.pause?.();
    document.getElementById('arcadeStepAway')?.click();
    record(
      'Arcade: Kestrel Bay cabinet steps back into bay cleanly',
      !ctx.skyRun?.inStation && ctx.skyRun?.mode === 'title' && !controls.frozen && !document.body.classList.contains('arcade-station'),
    );

    await walkRoute('Walk: Bay -> Expedition Relic Pedestal', [[2.5, 2.5], [-5.0, hd - 1.9]], { expectZone: 'bay' });
    await interactWith('bayTrophies', {
      expectCue: 'holo',
      verify: () => (ctx.trophies?.unlockedCount ?? 0) >= 1 || 'arcade trophy did not illuminate on pedestal',
    });

    await walkRoute('Walk: Bay -> Command Console', [[hw - 2.4, -5.0]], { expectZone: 'bay' });
    const moodBefore = ctx.settings.stationMood;
    await interactWith('bayConsole', { verify: () => ctx.settings.stationMood !== moodBefore || 'lighting mood did not cycle' });

    await walkRoute('Walk: Bay -> PIP-1 Drone', [[-2.5, 1.5]], { expectZone: 'bay', tol: 1.8 });
    await greetDrone('pip');

    // Bay -> Hallway -> Observation Pod
    await walkRoute(
      'Walk: Bay -> West Hallway -> Observation Pod',
      [
        [-hw + 1.2, hallZ],
        [-hw - 1.5, hallZ],
        [HALL.x0 - 0.5, hallZ],
        [POD.cx + 3.0, POD.cz],
      ],
      { expectZone: 'pod' },
    );

    // Pod Holo Table
    await walkRoute('Walk: Pod -> Holo Table', [[POD.cx + 2.2, POD.cz]], { expectZone: 'pod' });
    const holoBefore = life.podHolo.name;
    await interactWith('podHolo', { expectCue: 'holo', verify: () => life.podHolo.name !== holoBefore || 'holo mode did not change' });

    // Pod Transit Pad (step right onto pad center & verify walking off works too)
    await walkRoute('Walk: Pod -> Orbital Transit Pad', [[pod.pad.x, pod.pad.z]], { expectZone: 'pod', tol: 0.25 });
    controls.yaw = Math.PI / 2;
    controls.pitch = 0;
    simStep(0.02);
    const podAct = actionFor();
    record('Action: Pod Transit Pad ready', podAct?.label === 'TRANSIT', podAct ? podAct.label : 'none');

    // Pod -> Hallway -> Bay -> Airlock -> Ramp -> Apron
    await walkRoute(
      'Walk: Pod -> Hallway -> Bay -> Airlock -> Ramp -> Apron',
      [
        [POD.cx + 3.0, POD.cz],
        [HALL.x0 - 0.5, hallZ],
        [-hw + 1.2, hallZ],
        [airX, -hd + 1.5],
        [airX, AIRLOCK.zIn - 1.2],
        [airX, AIRLOCK.zOut - 0.8],
        [airX, AIRLOCK.rampEnd - 2.0],
      ],
      { expectZone: 'outdoors' },
    );
    record('Elevation: descended airlock ramp to apron', controls.pos.y < -2.0, `y=${controls.pos.y.toFixed(2)}`);

    // TERN-2 Scout Drone on Apron: round the foot of the ramp to the open apron
    // beside it, and wait there for the drone to come by on its round (35 s).
    await walkRoute('Walk: Apron -> TERN-2 Drone', [[AIRLOCK.x1 + 4, AIRLOCK.rampEnd], [-2, -16]], { expectZone: 'outdoors' });
    const tern = life.drones.find((x) => x.id === 'tern');
    for (let i = 0; tern && i < 800 && Math.hypot(tern.worldPos.x - controls.pos.x, tern.worldPos.z - controls.pos.z) > 4.5; i++) simStep(0.05);
    await greetDrone('tern');

    // Exo-Suit Tactical Mobility: Exo-Dash (KeyZ), Power Slide + Slide-Jump (KeyC + Space),
    // Kinetic Ground Slam (KeyC mid-air), 3D shockwave/dust VFX, and Exo Telemetry HUD
    const exoAnchor = controls.pos.clone();
    controls.yaw = 0;
    controls.pitch = 0;
    simStep(0.04);
    const exoZ0 = controls.pos.z;
    controls.keys.add('KeyZ');
    simStep(0.04);
    controls.keys.delete('KeyZ');
    for (let i = 0; i < 6; i++) simStep(0.04);
    const dashMoved = exoZ0 - controls.pos.z;
    const exoHudShown = Boolean(ui.exoGauge && !ui.exoGauge.hidden);
    const dashVfxShown = Boolean(exoFx && exoFx.mesh.count > 0);
    record(
      'Exo-Suit: Exo-Dash propels forward, spawns VFX & shows telemetry HUD',
      dashMoved > 2.0 && controls.dashCharges < 1.5 && exoHudShown && dashVfxShown,
      `moved=${dashMoved.toFixed(1)}m charges=${controls.dashCharges.toFixed(2)} hud=${exoHudShown}`,
    );

    controls.teleport(exoAnchor, 0, 0);
    controls.keys.add('KeyW');
    for (let i = 0; i < 10; i++) simStep(0.04);
    controls.keys.add('KeyC');
    let slid = false;
    let slideDip = 0;
    for (let i = 0; i < 8; i++) {
      simStep(0.04);
      if (controls.sliding) slid = true;
      slideDip = Math.min(slideDip, controls.eyeOffset);
    }
    const slideTag = ui.exoState?.textContent || '';
    controls.jumpQueued = true;
    simStep(0.04);
    const slideJumped = !controls.grounded && controls.vy > 4.5 && !controls.sliding;
    controls.keys.delete('KeyC');
    controls.keys.delete('KeyW');
    record(
      'Exo-Suit: Power Slide lowers stance & chains into Slide-Jump',
      slid && slideDip < -0.3 && slideTag === 'SLIDE' && slideJumped,
      `dip=${slideDip.toFixed(2)}m tag=${slideTag} vy=${controls.vy.toFixed(1)}`,
    );

    controls.teleport(exoAnchor, 0, 0);
    controls.pos.y = exoAnchor.y + 8;
    controls.grounded = false;
    controls.vy = 0;
    controls.keys.add('KeyC');
    simStep(0.04);
    controls.keys.delete('KeyC');
    const slamEntered = controls.slamming && ui.exoState?.textContent === 'SLAM';
    for (let i = 0; i < 30 && !controls.grounded; i++) simStep(0.04);
    const slamShockwave = Boolean(exoFx && exoFx.innerRing.visible && exoFx.outerRing.visible);
    record(
      'Exo-Suit: Kinetic Ground Slam plunges & fires 3D shockwave rings',
      slamEntered && controls.grounded && !controls.slamming && slamShockwave,
      `entered=${slamEntered} shockwave=${slamShockwave}`,
    );
    controls.teleport(exoAnchor, 0, 0);
    controls.dashCharges = controls.dashMax;
    exoFx?.reset();
    simStep(0.04);

    // A fall onto the edge used to leave the walker inside a collision
    // strip, unable to take even one step. Exercise the actual parked model.
    await ship.ensureClassLoaded(ship.shipClass);
    const edge = ship.group.localToWorld(new THREE.Vector3(0, 10, 3.05));
    controls.launch(edge, 0, 0, -20, 0);
    for (let i = 0; i < 20 && !controls.grounded; i++) simStep(0.05);
    const onHull = controls.grounded && controls.zone === 'outdoors' && controls.pos.y > ship.group.position.y + 3;
    controls.keys.add('KeyW');
    for (let i = 0; i < 12; i++) simStep(0.05);
    controls.keys.clear();
    record('Shuttle: land on the hull edge and walk across the roof', onHull && controls.pos.z < edge.z - 0.8
      && controls.canStandAt(controls.pos.x, controls.pos.y, controls.pos.z), controls.pos.toArray().join(', '));
    controls.teleport(exoAnchor, 0, 0);
    simStep(0.04);

    // Board Ibis-7 Shuttle on foot via its ramp!
    const rampBottomX = PAD.x + 1.3;
    const rampBottomZ = PAD.z + 6.4;
    await walkRoute(
      'Walk: Apron -> Ibis-7 Ramp -> Cabin -> Cockpit',
      [
        [rampBottomX, rampBottomZ + 2.0],
        [rampBottomX, rampBottomZ],
        [rampBottomX, PAD.z + 2.6],
        [rampBottomX, PAD.z],
        [PAD.x + 4.8, PAD.z],
      ],
      { expectZone: 'cockpit', tol: 0.6 },
    );
    const seatAct = actionFor();
    record('Action: Ibis-7 Cockpit seat ready', seatAct?.label === 'SEAT', seatAct ? seatAct.label : 'none');
    await interactWith('shuttlePilot', {
      verify: () => controls.mode === 'fly' || 'shuttlePilot did not enter fly mode',
    });
    leaveVehicle();
    simStep(0.05);

    // Walk back down the shuttle ramp to the apron, test boarding hatch, then walk to Rover
    await walkRoute(
      'Walk: Ibis-7 Cabin -> Ramp -> Apron',
      [
        [rampBottomX, PAD.z],
        [rampBottomX, PAD.z + 2.6],
        [rampBottomX, rampBottomZ + 1.2],
      ],
      { expectZone: 'outdoors', tol: 0.9 },
    );
    await interactWith('shuttleHatch', {
      verify: () => controls.zone === 'cabin' || 'shuttleHatch did not board cabin',
    });
    await walkRoute(
      'Walk: Ibis-7 Cabin -> Ramp -> Rover',
      [
        [rampBottomX, PAD.z],
        [rampBottomX, PAD.z + 2.6],
        [rampBottomX, rampBottomZ + 1.5],
        [rover.x - 2.8, rover.z],
      ],
      { expectZone: 'outdoors', tol: 1.2 },
    );

    // Real main.js -> SunShadow invalidation integration: stationary frames skip redraws,
    // and one-frame caster edits on a throttled frame still trigger a shadow refresh.
    if (sunShadow && outside?.sun?.shadow) {
      for (let i = 0; i < sunShadow.every + 1; i++) tickWorld(0);
      outside.sun.shadow.needsUpdate = false;
      let stationaryRedrew = false;
      for (let i = 0; i < sunShadow.every + 2; i++) {
        tickWorld(0);
        if (outside.sun.shadow.needsUpdate) stationaryRedrew = true;
      }

      // Align to a throttled frame, edit rover position for one frame only, then stay still.
      while (sunShadow.every > 1 && (sunShadow.frame % sunShadow.every) === 0) {
        outside.sun.shadow.needsUpdate = false;
        tickWorld(0);
      }
      const origRoverX = rover.x;
      outside.sun.shadow.needsUpdate = false;
      rover.x = origRoverX + 0.5;
      rover.place();
      tickWorld(0);
      const redrewOnThrottled = outside.sun.shadow.needsUpdate;
      let redrewAfterThrottle = false;
      for (let i = 0; i < sunShadow.every; i++) {
        tickWorld(0);
        if (outside.sun.shadow.needsUpdate) {
          redrewAfterThrottle = true;
          break;
        }
      }
      rover.x = origRoverX;
      rover.place();
      for (let i = 0; i < sunShadow.every + 1; i++) tickWorld(0);
      outside.sun.shadow.needsUpdate = false;
      let redrewAfterSettle = false;
      for (let i = 0; i < sunShadow.every + 2; i++) {
        tickWorld(0);
        if (outside.sun.shadow.needsUpdate) redrewAfterSettle = true;
      }

      // Same for a one-frame shuttle rotation edit on a throttled frame.
      while (sunShadow.every > 1 && (sunShadow.frame % sunShadow.every) === 0) {
        outside.sun.shadow.needsUpdate = false;
        tickWorld(0);
      }
      const origShipRotY = ship.group.rotation.y;
      outside.sun.shadow.needsUpdate = false;
      ship.group.rotation.y = origShipRotY + 0.15;
      tickWorld(0);
      let shipRedrewAfterThrottle = outside.sun.shadow.needsUpdate;
      for (let i = 0; i < sunShadow.every && !shipRedrewAfterThrottle; i++) {
        tickWorld(0);
        if (outside.sun.shadow.needsUpdate) shipRedrewAfterThrottle = true;
      }
      ship.group.rotation.y = origShipRotY;
      for (let i = 0; i < sunShadow.every + 1; i++) tickWorld(0);

      record(
        'Shadows: stationary surface frames skip redraws and throttled caster edits refresh',
        !stationaryRedrew && !redrewOnThrottled && redrewAfterThrottle && !redrewAfterSettle && shipRedrewAfterThrottle,
        `stationary=${stationaryRedrew} throttled=${redrewOnThrottled} after=${redrewAfterThrottle} settle=${redrewAfterSettle} ship=${shipRedrewAfterThrottle}`,
      );
    }

    // Board Rover via gaze interactable, drive it, toggle headlights, exit
    const roverAct = actionFor();
    record('Action: Rover enter ready', roverAct?.label === 'ENTER', roverAct ? roverAct.label : 'none');
    await interactWith('roverBoard', {
      verify: () => controls.mode === 'drive' || 'roverBoard did not enter drive mode',
    });
    record('Vehicle: entered Rover drive mode', controls.mode === 'drive', `mode=${controls.mode}`);
    const rx0 = rover.x;
    const rz0 = rover.z;
    controls.keys.add('KeyW');
    for (let i = 0; i < 25; i++) simStep(0.04);
    controls.keys.delete('KeyW');
    const roverMoved = Math.hypot(rover.x - rx0, rover.z - rz0);
    record('Vehicle: Rover drives freely on apron', roverMoved > 2.0, `moved ${roverMoved.toFixed(1)}m`);

    // Exercise Exocraft Rover turbo boost, powerslide drift, jump thrusters & gauge
    controls.keys.add('KeyW');
    controls.keys.add('ShiftLeft');
    for (let i = 0; i < 20; i++) simStep(0.04);
    const boostUsed = rover.boostFuel < 0.95;
    const boostPlumeOn = Boolean(rover.boostPlumes?.visible);
    const gaugeShown = Boolean(ui.roverGauge && !ui.roverGauge.hidden);
    controls.keys.delete('ShiftLeft');
    record('Vehicle: Rover turbo boost burns fuel & shows HUD gauge', boostUsed && boostPlumeOn && gaugeShown, `fuel=${rover.boostFuel.toFixed(2)}`);

    controls.keys.add('KeyA');
    controls.keys.add('KeyX');
    let driftPeak = 0;
    for (let i = 0; i < 24; i++) {
      simStep(0.04);
      driftPeak = Math.max(driftPeak, rover.driftCharge);
    }
    controls.keys.delete('KeyX');
    controls.keys.delete('KeyA');
    simStep(0.04);
    record('Vehicle: Rover powerslide drift charges & fires mini-turbo', driftPeak >= 0.45 && rover.surgeTimer > 0, `peak=${driftPeak.toFixed(2)} surge=${rover.surgeTimer.toFixed(2)}`);

    controls.jumpQueued = true;
    let jumpApex = 0;
    for (let i = 0; i < 35; i++) {
      simStep(0.04);
      jumpApex = Math.max(jumpApex, rover.airY);
    }
    controls.keys.delete('KeyW');
    record('Vehicle: Rover jump thrusters hop and land cleanly', jumpApex > 1.2 && !rover.airborne, `apex=${jumpApex.toFixed(2)}m`);

    const hlOn = rover.toggleHeadlights();
    record('Vehicle: Rover headlights toggle', hlOn === true, 'ON');
    rover.toggleHeadlights();

    // Test Serath Rover Circuit (drive through all 5 glowing apron gates!)
    if (circuit) {
      // Spy on the real play path so the record/medal fanfares can be asserted.
      const played = [];
      let pristinePlay = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (name, opts) => { played.push(typeof name === 'string' ? name : String(name)); return orig.call(sound, name, opts); };
          pristinePlay = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        // Seed a gold-tier best first, so the HUD status line can be checked for
        // the BEST + MEDAL readout mid-lap — and the record lap earns the (new)
        // gold medal, the headliner of the medal ceremony.
        codex.roverBestSec = 12.0;
        circuit.bestSec = 12.0;
        for (const g of circuit.gates) {
          rover.x = g.pos.x;
          rover.z = g.pos.z;
          rover.speed = 12;
          rover.place();
          circuit.cooldown = 0;
          simStep(0.05);
        }
        // After the 5-gate run, the lap is running (waiting on the finish gate) —
        // the status line must carry the seeded best time AND its medal.
        const midLap = circuit.active ? circuit.statusText : null;
        record(
          'Toy: Rover Circuit HUD shows the best lap mid-lap',
          Boolean(midLap && /BEST/.test(midLap) && midLap.includes('12.00')),
          midLap ?? 'lap did not start',
        );
        record(
          'Toy: Rover Circuit HUD shows the best medal mid-lap',
          Boolean(midLap && /GOLD/.test(midLap)),
          midLap ?? 'lap did not start',
        );
        // The live pace readout: a fresh lap is on pace for gold, and the pace
        // drops (then disappears) as the lap burns toward bronze and past it.
        record(
          'Toy: Rover Circuit HUD shows the projected medal pace mid-lap',
          Boolean(midLap && /GOLD PACE/.test(midLap)),
          midLap ?? 'lap did not start',
        );
        const savedElapsed = circuit.elapsed;
        circuit.elapsed = 25;
        const bronzeLap = circuit.statusText;
        record(
          'Toy: Rover Circuit pace drops to bronze when the lap runs long',
          Boolean(bronzeLap && /BRONZE PACE/.test(bronzeLap)),
          bronzeLap ?? 'lap did not start',
        );
        circuit.elapsed = 60;
        const noMedalLap = circuit.statusText;
        record(
          'Toy: Rover Circuit hides the pace once no medal is reachable',
          Boolean(noMedalLap && !/PACE/.test(noMedalLap)),
          noMedalLap ?? 'lap did not start',
        );
        // The next gate pulses in the projected medal's color, so the pace is
        // visible on the track itself — gold while on pace, dim off the lap.
        const savedNext = circuit.nextIndex;
        circuit.nextIndex = 1;
        circuit.elapsed = 10;
        circuit.update(0.05, 1.0, { aboard: false, mode: 'drive', rover });
        record(
          'Toy: Rover Circuit next gate pulses in the projected medal color',
          circuit.gates[1].mat.color.getHex() === 0xffd700,
          `color=${circuit.gates[1].mat.color.getHex()}`,
        );
        record(
          'Toy: Rover Circuit off-lap gates stay dim',
          circuit.gates[2].mat.color.getHex() === 0x62b8aa,
          `color=${circuit.gates[2].mat.color.getHex()}`,
        );
        circuit.nextIndex = savedNext;
        circuit.elapsed = savedElapsed;
        // Cross Start/Finish gate 0 to finish the lap — a record lap AND the
        // first gold-medal ceremony, so the medal fanfare fires instead of newRecord.
        rover.x = circuit.gates[0].pos.x;
        rover.z = circuit.gates[0].pos.z;
        rover.speed = 14;
        rover.place();
        circuit.cooldown = 0;
        simStep(0.05);
        record('Toy: Rover Circuit full 5-gate lap recorded', codex.roverBestSec !== null && codex.milestones.has('circuit'), `best=${codex.roverBestSec}s`);
        record(
          'Toy: Rover Circuit stamps the lap medal and persists it',
          codex.circuitMedals.has('gold') && codex.circuitMedals.size === 1,
          `medals=[${[...codex.circuitMedals].join(', ')}]`,
        );
        record(
          'Audio: circuit medal fanfare fires on the first-tier medal',
          played.includes('medal') && !played.includes('newRecord'),
          played.includes('medal') ? '' : `played=[${played.join(', ')}]`,
        );
        // A second record lap with no new medal (gold already earned) keeps the
        // sparkling record fanfare instead of the medal stamp.
        codex.roverBestSec = 0.99;
        circuit.bestSec = 0.99;
        for (const g of circuit.gates) {
          rover.x = g.pos.x;
          rover.z = g.pos.z;
          rover.speed = 12;
          rover.place();
          circuit.cooldown = 0;
          simStep(0.05);
        }
        rover.x = circuit.gates[0].pos.x;
        rover.z = circuit.gates[0].pos.z;
        rover.speed = 14;
        rover.place();
        circuit.cooldown = 0;
        simStep(0.05);
        record(
          'Audio: plain record lap without a new medal keeps the newRecord fanfare',
          played.includes('newRecord'),
          played.includes('newRecord') ? '' : `played=[${played.join(', ')}]`,
        );
        record(
          'Toy: Rover Circuit medal fires only once per tier',
          played.filter((n) => n === 'medal').length === 1,
          `medal=${played.filter((n) => n === 'medal').length} newRecord=${played.filter((n) => n === 'newRecord').length}`,
        );
        record(
          'Toy: Rover Circuit carries the persisted best into the circuit',
          circuit.bestSec === codex.roverBestSec && circuit.bestSec !== null,
          `circuit=${circuit.bestSec}s codex=${codex.roverBestSec}s`,
        );
      } finally {
        if (pristinePlay) delete sound.play;
      }
    } else {
      record('Circuit: section present', false, 'circuit missing from speedrun context');
    }

    leaveVehicle();
    simStep(0.05);
    record('Vehicle: exited Rover cleanly', controls.mode === 'walk', `mode=${controls.mode}`);

    // Mining Camp 04 & Crystal Cluster Sampling + Radar Pulse
    goTo('camp');
    await waitFadeClear();
    await walkRoute(
      'Walk: Mining Camp 04 -> Deep-Core Rig',
      [[outside.camp.x - 6.5, outside.camp.z - 4.0]],
      { expectZone: 'miningCamp', tol: 1.2 },
    );
    await interactWith('miningRig', {
      verify: () => (life.miningActive && codex.milestones.has('mining')) || 'mining rig did not activate',
    });

    // Audio: the extractor hum engages while the rig runs (through the real
    // sound.update path) and fades the moment the rig goes back to standby.
    try {
      await ensureAudioRunning();
      const camp = outside.camp;
      sound?.update?.({
        zone: 'outdoors',
        camera,
        mining: { x: camp.x, y: camp.y + 2, z: camp.z, active: true, dist: 8 },
        spaceMix: 0,
      });
      const after = sound?.miningHum;
      record(
        'Audio: mining extractor hum engages while the rig runs',
        Boolean(after && after.gain > 0 && after.gain <= 0.5),
        after ? `gain=${after.gain.toFixed(3)} · dist=${after.dist}` : 'hum did not engage',
      );
      sound?.update?.({ zone: 'outdoors', camera, mining: null, spaceMix: 0 });
      record(
        'Audio: mining extractor hum fades with the rig on standby',
        !sound?.miningHum,
        sound?.miningHum ? 'hum stayed engaged' : 'faded out',
      );
    } catch (err) {
      record('Audio: mining extractor hum never throws', false, String(err?.message || err));
    }

    // Audio: Serath wind is present at the camp — zone 'miningCamp' is not
    // 'outdoors' to the audio bed, so it used to read as a silent rock field.
    // The bed is driven by the live game loop, which races the poll on slow
    // software renderers — so the loop is paused, the real update() path is
    // driven with the same zone the game loop passes, and the crossfade must
    // climb past halfway. The loop is restored in a finally block.
    try {
      await ensureAudioRunning();
      let loopStopped = false;
      try {
        stopLoop?.();
        loopStopped = true;
        // Simulate a fresh entry into the camp — the bed starts clean, so the
        // assertion actually proves zone 'miningCamp' lights the wind rather
        // than trusting an already-climbing bed left by the walk.
        if (sound?._bedMix) sound._bedMix.wind = 0;
        let wind = 0;
        for (let i = 0; i < 150; i++) {
          sound?.update?.({ zone: 'miningCamp', camera, spaceMix: 0 });
          wind = Math.sin((sound?._bedMix?.wind ?? 0) * Math.PI * 0.5);
          if (wind >= 0.5) break;
          await nextFrame();
        }
        record(
          'Audio: Serath wind engages at Mining Camp 04',
          wind >= 0.5,
          `windGain=${wind.toFixed(3)}`,
        );
      } finally {
        if (loopStopped) restartLoop?.();
      }
    } catch (err) {
      record('Audio: Serath wind engages at Mining Camp 04', false, String(err?.message || err));
    }

    // World: Serath Wind Drift — the ambient dust streams across the open
    // frontier. Snapshot the mote positions, advance, and require the motes to
    // have moved (a live drift, not a frozen particle burst) and the layer to
    // be faded in with real opacity.
    try {
      const dustFront = life?.dustFront;
      if (!dustFront) {
        record('World: Serath Wind Drift streams across the open frontier', false, 'dust layer missing');
      } else {
        const snapshot = dustFront.geometry.attributes.position.array.slice();
        simStep(0.05);
        await nextFrame();
        const live = dustFront.geometry.attributes.position.array;
        // Require the x drift specifically — the gentle vertical bob alone
        // must not satisfy the guard (a frozen drift behind a living bob is
        // what the guard exists to catch).
        let moved = false;
        for (let i = 0; i < live.length; i += 3) if (Math.abs(live[i] - snapshot[i]) > 1e-6) { moved = true; break; }
        record(
          'World: Serath Wind Drift streams across the open frontier',
          dustFront.visible && (life?.dustFrontOpacity ?? 0) > 0.12 && moved,
          `opacity=${(life?.dustFrontOpacity ?? 0).toFixed(2)} visible=${dustFront.visible} moved=${moved}`,
        );
      }
    } catch (err) {
      record('World: Serath Wind Drift streams across the open frontier', false, String(err?.message || err));
    }

    // World: VESK-4 Camp Scout Drone — the mining rig's own escort patrols the
    // camp apron. Snapshot its position, advance, and require it to have moved
    // (a live patrol, not a frozen hover); a second check walks up and greets
    // it through the real pitch path.
    try {
      const vesk = life?.drones.find((x) => x.id === 'vesk');
      if (!vesk) {
        record('World: VESK-4 camp scout drone patrols the apron', false, 'drone missing');
      } else {
        const before = vesk.worldPos.clone();
        simStep(0.05);
        await nextFrame();
        const live = vesk.worldPos;
        // Require horizontal movement specifically — the gentle vertical bob
        // alone must not satisfy the guard (a frozen patrol behind a living
        // bob is what the guard exists to catch). Orbital speed is bounded
        // below at ~0.44 m/s, so this window is safe from a frame-phase lull.
        const moved = Math.hypot(live.x - before.x, live.z - before.z) > 1e-4;
        record(
          'World: VESK-4 camp scout drone patrols the apron',
          moved && vesk.mesh.visible,
          `moved=${moved} pos=(${live.x.toFixed(1)}, ${live.y.toFixed(1)}, ${live.z.toFixed(1)})`,
        );
        await greetDrone('vesk');
        // Teleport back to the rig — the grav-orb below needs the player in
        // the camp's clear west/south apron, not stranded beside the drone.
        controls.teleport(
          new THREE.Vector3(outside.camp.x - 6.5, ctx.groundHeight ? ctx.groundHeight(outside.camp.x - 6.5, outside.camp.z - 4.0) : outside.camp.y, outside.camp.z - 4.0),
          -Math.PI / 2, 0,
        );
        simStep(0.05);
      }
    } catch (err) {
      record('World: VESK-4 camp scout drone patrols the apron', false, String(err?.message || err));
    }

    // Mining Camp 04 Grav-Orb toy (launch + hoop goal — the same Striker test the
    // bay and concourse orbs get, against the camp's own clear apron bounds)
    const campOrb = orbs?.orbs.find((o) => o.id === 'orb-camp');
    if (campOrb) {
      orbs.resetOrb('orb-camp');
      simStep(0.05);
      await interactWith('orb-camp', { verify: () => campOrb.vel.length() > 3 || 'camp orb did not launch' });
      // Aim a clean shot into the floating holo-hoop to verify goal scoring
      const campScoreBefore = codex.orbScore;
      campOrb.group.position.copy(campOrb.hoop).add(new THREE.Vector3(0.4, 0, 0.4));
      campOrb.vel.set(-4.5, 0.6, -4.5);
      for (let i = 0; i < 8; i++) simStep(0.03);
      record('Toy: Camp Grav-Orb scores through holo-hoop', codex.orbScore > campScoreBefore && campOrb.streak >= 1, `score=${campScoreBefore}->${codex.orbScore} streak=${campOrb.streak}`);
      // The camp hoop must clear the camp equipment and sit above the terrain
      record(
        'Toy: Camp Grav-Orb hoop sits clear of the rig and above the ground',
        Math.hypot(campOrb.hoop.x - outside.camp.x, campOrb.hoop.z - outside.camp.z) > 3.2 && campOrb.hoop.y > outside.camp.y + 0.5 && campOrb.hoop.y - outside.camp.y < 3.4,
        `hoop at (${campOrb.hoop.x.toFixed(1)}, ${campOrb.hoop.y.toFixed(1)}, ${campOrb.hoop.z.toFixed(1)}) target camp (${outside.camp.x.toFixed(1)}, ${outside.camp.z.toFixed(1)})`,
      );
      // Re-home the orb so the return walk and the pristine-reset assertion see it still.
      orbs.resetOrb('orb-camp');
      simStep(0.05);
    } else {
      record('Toy: Camp Grav-Orb present', false, 'campOrb missing from speedrun context');
    }

    // Scan 3 distinct Serath crystal species & trigger Radar Pulse (completes Chapter 2!)
    triggerRadarPulse();
    record('Scanner: Radar pulse triggered on Serath', Boolean(interactables.pulse), 'pulse active');

    // Audio: marked crystals within hearing answer the pulse. Teleport next to
    // the first unscanned cluster (the same seam the species loop uses), then
    // spy on the real play() path and assert the wiring fires the cue at the
    // cluster's own species frequency.
    const sparkle = outside.crystals.find((c) => !codex.crystals.has(c.index));
    if (sparkle && controls?.teleport) {
      const sparkleY = ctx.groundHeight ? ctx.groundHeight(sparkle.x - 4.2, sparkle.z) : sparkle.y;
      controls.teleport(new THREE.Vector3(sparkle.x - 4.2, sparkleY, sparkle.z), -Math.PI / 2, 0);
      simStep(0.05);
      const played = [];
      let pristine = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (name, opts) => { played.push({ name, opts }); return orig.call(sound, name, opts); };
          pristine = true;
          triggerRadarPulse();
          const pings = played.filter((p) => p.name === 'crystalPing');
          const expectedFreq = CRYSTAL_HZ[sparkle.typeIndex % CRYSTAL_HZ.length];
          const freqOk = pings.some((p) => Math.abs(p.opts.freq - expectedFreq) < 0.5);
          record(
            'Audio: crystals answer the radar pulse',
            pings.length >= 1 && freqOk,
            pings.length >= 1 ? `${pings.length} ping(s) · nearest ${Math.round(pings[0].opts.freq)} Hz` : 'no pings fired',
          );
        } else {
          record('Audio: crystals answer the radar pulse', false, 'sound unavailable');
        }
      } catch (err) {
        record('Audio: crystals answer the radar pulse', false, String(err?.message || err));
      } finally {
        if (pristine) delete sound.play;
      }
    }
    const seenTypes = new Set();
    for (const c of outside.crystals) {
      if (seenTypes.has(c.typeIndex)) continue;
      seenTypes.add(c.typeIndex);
      const standY = ctx.groundHeight ? ctx.groundHeight(c.x - 4.2, c.z) : c.y;
      controls.teleport(new THREE.Vector3(c.x - 4.2, standY, c.z), -Math.PI / 2, 0);
      simStep(0.05);
      await interactWith(`crystal-${c.index}`, {
        label: `Interact: Serath Crystal Species #${seenTypes.size}`,
        verify: () => codex.crystalTypes.size >= seenTypes.size || 'codex species count did not increment',
      });
      if (seenTypes.size >= 3) break;
    }

    // Audio: the crystal resonance hum must engage near a cluster (through the
    // real sound.update path) and fade to nothing once no cluster is nearby.
    const humCrystal = outside.crystals[0];
    try {
      await ensureAudioRunning();
      sound?.update?.({
        zone: 'outdoors',
        camera,
        crystal: {
          x: humCrystal.x,
          y: humCrystal.y + 2,
          z: humCrystal.z,
          freq: CRYSTAL_HZ[humCrystal.typeIndex % CRYSTAL_HZ.length],
          scanned: codex.crystals.has(humCrystal.index),
          dist: 6,
        },
      });
      const after = sound?.crystalHum;
      record(
        'Audio: crystal resonance hum engages near a cluster',
        Boolean(after && after.gain > 0 && after.gain <= 0.12),
        after ? `gain=${after.gain.toFixed(3)} · freq=${after.freq} Hz · scanned=${after.scanned}` : 'hum did not engage',
      );
      sound?.update?.({ zone: 'outdoors', camera, crystal: null });
      record(
        'Audio: crystal resonance hum fades with no nearby cluster',
        !sound?.crystalHum,
        sound?.crystalHum ? 'hum stayed engaged' : 'faded out',
      );
      // Audio: milestone toasts must fire the milestone fanfare through the real
      // codex → onNotify → sound path (no codex state mutation).
      const played = [];
      let pristine = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (name, opts) => { played.push(name); return orig.call(sound, name, opts); };
          pristine = true;
          codex.onNotify('SURVEY MILESTONE', 'Test Milestone');
          record(
            'Audio: milestone fanfare fires via the codex onNotify path',
            played.includes('milestone'),
            played.includes('milestone') ? '' : `played=[${played.join(', ')}]`,
          );
        } else {
          record('Audio: milestone fanfare fires via the codex onNotify path', false, 'sound unavailable');
        }
      } catch (err) {
        record('Audio: milestone fanfare never throws', false, String(err?.message || err));
      } finally {
        if (pristine) delete sound.play;
      }
    } catch (err) {
      record('Audio: crystal resonance hum never throws', false, String(err?.message || err));
    }

    // Signal Ridge beacon — the landmark on the road: re-arm it and confirm the
    // survey milestone records and the ring fires, the same interaction a
    // player does in the world. The beacon now holds a lit signal after re-arm:
    // a persistent additive pillar and a soft spatial hum that fades with
    // distance, both through the real paths — the world's waymark stays lit
    // for the whole approach to the camp instead of flashing once.
    await verifySurfaceLandmark({
      landmark: 'beacon', standDx: 4.4, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Signal Ridge beacon is dark before re-arm', !outside.beacon.isHeld() && !outside.beacon.beam?.visible && !outside.beacon.ring?.visible, '');
      },
      interact: { id: 'signalRidge', label: 'Interact: Signal Ridge beacon', cue: 'signal', milestone: 'ridge', unrecorded: 'Signal Ridge milestone not recorded' },
      run: async () => {
        record('World: Signal Ridge beacon rings on re-arm', outside.beacon.ring?.visible === true, '');
        record('World: Signal Ridge beacon holds its signal after re-arm', outside.beacon.isHeld() === true, '');
        // The held beam fades in over ~1.4 s — let the frame loop run past the fade.
        for (let i = 0; i < 40; i++) simStep(0.05);
        record('World: Signal Ridge beacon beam is visibly held', outside.beacon.beam?.visible === true, outside.beacon.beam?.visible ? `opacity=${outside.beacon.beam.material.opacity.toFixed(3)}` : 'beam stayed dark');

        // Audio: the held hum engages through the real sound.update path and
        // fades with the hold — the same contract as the mining hum.
        await verifyLandmarkHum(outside.beacon, {
          key: 'beacon', hum: 'beaconHum', max: 0.3, dy: 4, dist: 8,
          engage: 'Audio: Signal Ridge beacon hum engages while the beacon holds', missing: 'hum did not engage',
          fade: 'Audio: Signal Ridge beacon hum fades when the beacon is disarmed', stayed: 'hum stayed engaged',
          error: 'Audio: Signal Ridge beacon hum never throws',
        });
        // The real drive loop is still running with the beacon held — sim one
        // real frame so the hum plumbing (isHeld -> sound.update) runs with the
        // player standing next to the spire. A crash here fails the run.
        simStep(0.05);
      },
    });

    // Resonant Choir Spire — the rare triple-axis crystal landmark: resonate it
    // and confirm the milestone records, the chord rings fire and the spire
    // holds its lit state — the same interaction a surveyor does in the world.
    // The species the spire reveals still counts as a discovery (it is the
    // rarest species, hard to find), so the chapter-2 task advances too.
    await verifySurfaceLandmark({
      landmark: 'spire', standDx: 4.6, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Choir Spire is dark before resonance', !outside.spire.isHeld() && !outside.spire.beam?.visible && !outside.spire.pulseRings?.some((m) => m.visible), '');
      },
      interact: { id: 'choirSpire', label: 'Interact: Resonant Choir Spire', cue: 'choir', milestone: 'spire', unrecorded: 'Choir Spire milestone not recorded' },
      run: async () => {
        record('World: Choir Spire fires its chord rings', outside.spire.pulseRings?.some((m) => m.visible) === true, '');
        record('World: Choir Spire holds its lit state after resonance', outside.spire.isHeld() === true, '');
        record('World: Choir Spire reveals the singing-spire species', codex.crystalTypes.has('singing-spire'), '');
        // The held beam fades in over ~1.8 s — let the frame loop run past the fade.
        for (let i = 0; i < 40; i++) simStep(0.05);
        record('World: Choir Spire beam is visibly held', outside.spire.beam?.visible === true, outside.spire.beam?.visible ? `opacity=${outside.spire.beam.material.opacity.toFixed(3)}` : 'beam stayed dark');

        // Audio: the held hum engages through the real sound.update path and
        // fades with the hold — the same contract as the mining and beacon hums.
        await verifyLandmarkHum(outside.spire, {
          key: 'spire', hum: 'spireHum', max: 0.24, dy: 4, dist: 8,
          engage: 'Audio: Choir Spire hum engages while the spire holds', missing: 'hum did not engage',
          fade: 'Audio: Choir Spire hum fades when the spire is disarmed', stayed: 'hum stayed engaged',
          error: 'Audio: Choir Spire hum never throws',
        });
        // The real drive loop is still running with the spire held — sim one
        // real frame so the hum plumbing (isHeld -> sound.update) runs with the
        // player standing next to the spire. A crash here fails the run.
        simStep(0.05);
      },
    });

    // Piezo Cavity — the hidden twilight landmark: quiet at noon, resonating
    // at low sun, rings on listen and records the milestone. The sun is set
    // directly — the same value the world itself reads — so the resonance is
    // exercised deterministically; it is restored before the pristine check.
    await verifySurfaceLandmark({
      landmark: 'cavity', standDx: 5.8, yaw: Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Piezo Cavity is silent at noon', !outside.cavity.isResonating() && outside.cavity.resonance === 0 && !outside.cavity.ring?.visible && !outside.cavity.beam?.visible && !outside.cavity.pool?.visible, '');
        const sunBefore = ctx.settings?.sun ?? 0.3;
        ctx.settings.sun = 0.08;
        for (let i = 0; i < 45; i++) simStep(0.05);
        record('World: Piezo Cavity resonates at low sun', outside.cavity.resonance > 0.5 && outside.cavity.isResonating(), `res=${outside.cavity.resonance.toFixed(2)}`);
        record('World: Piezo Cavity shows its shimmer while resonating', outside.cavity.beam?.visible === true && outside.cavity.pool?.visible === true && (outside.cavity.crystalMat?.opacity ?? 0) > 0.66, `opacity=${outside.cavity.crystalMat?.opacity?.toFixed(2)}`);
        ctx.settings.sun = sunBefore;

      },
      interact: { id: 'piezoCavity', label: 'Interact: Piezo Cavity', cue: 'cavity', milestone: 'cavity', unrecorded: 'Piezo Cavity milestone not recorded' },
      run: async () => {
        record('World: Piezo Cavity rings on listen', outside.cavity.ring?.visible === true, '');
        // Let the ring rise and fade — the same one-shot pulse the listen fires.
        for (let i = 0; i < 45; i++) simStep(0.05);
        record('World: Piezo Cavity ring fades after the pulse', !outside.cavity.ring?.visible, '');

        // Audio: the held hum engages through the real sound.update path and
        // fades when the cavity is quiet — the same contract as the beacon.
        try {
          await ensureAudioRunning();
          const c = outside.cavity;
          sound?.update?.({
            zone: 'outdoors',
            camera,
            cavity: { x: c.x, y: c.y + 2, z: c.z, active: true, dist: 8, res: 1 },
            spaceMix: 0,
          });
          const after = sound?.cavityHum;
          record(
            'Audio: Piezo Cavity hum engages while the cavity resonates',
            Boolean(after && after.gain > 0 && after.gain <= 0.3),
            after ? `gain=${after.gain.toFixed(3)} · dist=${after.dist}` : 'hum did not engage',
          );
          sound?.update?.({
            zone: 'outdoors',
            camera,
            cavity: { x: c.x, y: c.y + 2, z: c.z, active: false, dist: 8, res: 1 },
            spaceMix: 0,
          });
          record(
            'Audio: Piezo Cavity hum fades when the cavity is quiet',
            !sound?.cavityHum,
            sound?.cavityHum ? 'hum stayed engaged' : 'faded out',
          );
        } catch (err) {
          record('Audio: Piezo Cavity hum never throws', false, String(err?.message || err));
        }
        // The real drive loop is still running — sim one real frame so the hum
        // plumbing (isResonating -> sound.update) runs with the player nearby.
        simStep(0.05);
      },
    });

    // Meridian Lens — the survey post on the ridge: dark before the survey,
    // rings the lens and every landmark on the frontier when aligned, and holds
    // a lit survey beam afterwards — the same interaction a surveyor does in
    // the world. The survey reaches the beacon, the spire and the cavity with
    // one action, so the whole frontier answers the survey.
    await verifySurfaceLandmark({
      landmark: 'lens', standDx: 4.4, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Meridian Lens is dark before the survey', !outside.lens.isHeld() && !outside.lens.ring?.visible && !outside.lens.beam?.visible && !outside.lens.daisRing?.visible, '');
      },
      interact: { id: 'meridianLens', label: 'Interact: Meridian Lens', cue: 'survey', milestone: 'lens', unrecorded: 'Meridian Lens milestone not recorded' },
      run: async () => {
        record('World: Meridian Lens rings on survey', outside.lens.ring?.visible === true, '');
        record('World: Meridian Lens holds its survey after aligning', outside.lens.isHeld() === true, '');
        record('World: the survey reaches the beacon', outside.beacon?.ring?.visible === true, '');
        record('World: the survey reaches the Choir Spire', outside.spire?.pulseRings?.some((m) => m.visible) === true, '');
        record('World: the survey reaches the Piezo Cavity', outside.cavity?.ring?.visible === true, '');
        // Let the lens fade in and the landmark rings rise and fade.
        for (let i = 0; i < 70; i++) simStep(0.05);
        record('World: Meridian Lens beam is visibly held', outside.lens.beam?.visible === true, outside.lens.beam?.visible ? `opacity=${outside.lens.beam.material.opacity.toFixed(3)}` : 'beam stayed dark');
        record('World: Meridian Lens dais ring lights with the hold', outside.lens.daisRing?.visible === true, '');
        record('World: the survey rings fade after the pulse', !outside.beacon?.ring?.visible && !outside.spire?.pulseRings?.some((m) => m.visible) && !outside.cavity?.ring?.visible, 'survey rings did not clear');

        // Audio: the held hum engages through the real sound.update path and
        // fades with the hold — the same contract as the beacon and the spire.
        await verifyLandmarkHum(outside.lens, {
          key: 'lens', hum: 'lensHum', max: 0.3, dy: 6, dist: 8,
          engage: 'Audio: Meridian Lens hum engages while the lens holds', missing: 'hum did not engage',
          fade: 'Audio: Meridian Lens hum fades when the lens is disarmed', stayed: 'hum stayed engaged',
          error: 'Audio: Meridian Lens hum never throws',
        });
        // The real drive loop is still running with the lens held — sim one
        // real frame so the hum plumbing (isHeld -> sound.update) runs with the
        // player standing next to the lens. A crash here fails the run.
        simStep(0.05);
      },
    });

    // Windvane — the weather instrument on the Signal Ridge: always alive
    // (derived, never a stored hold), snapping onto the wind bearing when a
    // reading is logged. No hold means there is nothing to reset but the ring
    // and the snap snapshot — the same one-shot pattern as the cavity.
    await verifySurfaceLandmark({
      landmark: 'windvane', standDx: 4.2, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Windvane is idle before the reading', !outside.windvane.ring?.visible && !outside.windvane.snapping(), '');
      },
      interact: { id: 'windvane', label: 'Interact: Windvane', cue: 'vane', milestone: 'windwatch', unrecorded: 'Windvane milestone not recorded' },
      run: async () => {
        record('World: Windvane fires its ring on the reading', outside.windvane.ring?.visible === true, '');
        record('World: Windvane snaps onto the wind bearing', outside.windvane.snapping() === true, '');
        // Let the ring rise and fade — the same one-shot pulse the cavity rings.
        for (let i = 0; i < 40; i++) simStep(0.05);
        record('World: Windvane ring fades after the reading', !outside.windvane.ring?.visible, '');
        record('World: Windvane resumes its idle wobble', !outside.windvane.snapping(), '');

        // Audio: the vane's whistle engages through the real sound.update path
        // while the player is near the ridge and fades when the vane is gone —
        // the same contract as the beacon's held hum, but always-on (derived).
        await verifyLandmarkHum(outside.windvane, {
          key: 'vane', hum: 'vaneHum', max: 0.06, dy: 8.9, dist: 8,
          engage: 'Audio: Windvane whistle engages near the ridge', missing: 'whistle did not engage',
          fade: 'Audio: Windvane whistle fades when the vane is unreadable', stayed: 'whistle stayed engaged',
          error: 'Audio: Windvane whistle never throws',
        });
        // The real drive loop is still running — sim one real frame so the hum
        // plumbing (derived from position -> sound.update) runs with the player
        // standing next to the vane. A crash here fails the run.
        simStep(0.05);
      },
    });

    // Hollow Spire — the broken survey tower on the far western mesa rim: a
    // derelict ruin, distinct from the Engineered Signal Ridge (a live
    // waymark) and the Piezo Cavity (a derived twilight landmark). Awakening
    // it rings the ring, holds the cold signal pillar and records the milestone.
    await verifySurfaceLandmark({
      landmark: 'hollow', standDx: 4.6, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Hollow Spire is broken and dark before awakening', !outside.hollow.isHeld() && !outside.hollow.ring?.visible && !outside.hollow.beam?.visible && !outside.hollow.collar?.visible, '');
      },
      interact: { id: 'hollowSpire', label: 'Interact: Hollow Spire', cue: 'hollow', milestone: 'hollow', unrecorded: 'Hollow Spire milestone not recorded' },
      run: async () => {
        record('World: Hollow Spire rings on awakening', outside.hollow.ring?.visible === true, '');
        record('World: Hollow Spire holds its signal after awakening', outside.hollow.isHeld() === true, '');
        // The held beam fades in over ~1.4 s — let the frame loop run past the fade.
        for (let i = 0; i < 40; i++) simStep(0.05);
        record('World: Hollow Spire beam is visibly held', outside.hollow.beam?.visible === true, outside.hollow.beam?.visible ? `opacity=${outside.hollow.beam.material.opacity.toFixed(3)}` : 'beam stayed dark');
        record('World: Hollow Spire collar lights with the hold', outside.hollow.collar?.visible === true, outside.hollow.collar?.visible ? `color=${outside.hollow.collar.material.color.getHexString()}` : 'collar stayed dark');

        // Audio: the held drone engages through the real sound.update path and
        // fades with the hold — the same contract as the beacon, but colder.
        await verifyLandmarkHum(outside.hollow, {
          key: 'hollow', hum: 'hollowHum', max: 0.22, dy: 4, dist: 8,
          engage: 'Audio: Hollow Spire drone engages while the spire holds', missing: 'drone did not engage',
          fade: 'Audio: Hollow Spire drone fades when the spire is disarmed', stayed: 'drone stayed engaged',
          error: 'Audio: Hollow Spire drone never throws',
        });
        // The real drive loop is still running with the hollow held — sim one
        // real frame so the hum plumbing (isHeld -> sound.update) runs with the
        // player standing next to the spire. A crash here fails the run.
        simStep(0.05);
      },
    });

    // The Driftstones — a ring of nine basalt stones on the western plains,
    // distinct from the Hollow Spire (a broken ruin) and the Windvane (a single
    // instrument): a wind-worn circle that rings once on interaction. A derived
    // landmark — the stones shimmer with proximity, never a stored hold — and a
    // fresh expedition drops only the one-shot ring and the glow.
    await verifySurfaceLandmark({
      landmark: 'drift', standDx: 4.6, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Driftstones are dark before ringing', !outside.drift.ring?.visible, '');
      },
      interact: { id: 'driftstones', label: 'Interact: Driftstones', cue: 'driftstone', milestone: 'driftstones', unrecorded: 'Driftstones milestone not recorded' },
      run: async () => {
        record('World: Driftstones ring on awakening', outside.drift.ring?.visible === true, '');

        // Audio: the chime shimmer engages through the real sound.update path and
        // fades when the circle is unreadable — the same contract as the vane, but
        // a soft chord voice.
        await verifyLandmarkHum(outside.drift, {
          key: 'drift', hum: 'driftHum', max: 0.09, dy: 2.6, dist: 8,
          engage: 'Audio: Driftstones chime engages while the circle reads', missing: 'chime did not engage',
          fade: 'Audio: Driftstones chime fades when the circle is quiet', stayed: 'chime stayed engaged',
          error: 'Audio: Driftstones chime never throws',
        });
        // The real drive loop is still running with the circle near — sim one
        // real frame so the hum plumbing (proximity -> sound.update) runs with the
        // player standing next to the stones. A crash here fails the run.
        simStep(0.05);
      },
    });

    // The Stillwater Lagoon — a mirror-still pool on the western plains with a
    // shore cup, distinct from the Hollow Spire (a broken ruin) and the
    // Driftstones (a ring of stones): a still body of water with a surveyor's
    // drinking trough. A derived landmark — the rim veil breathes with
    // proximity, never a stored hold — and a fresh expedition drops only the
    // one-shot ripple and the veil.
    if (outside?.lagoon) {
      record('World: Stillwater Lagoon is dark before sipping', !outside.lagoon.ring?.visible, '');
      const cup = outside.lagoon.cup;
      const standX = cup.x + 4.6;
      const standY = ctx.groundHeight ? ctx.groundHeight(standX, cup.z) : cup.y;
      controls.teleport(new THREE.Vector3(standX, standY, cup.z), -Math.PI / 2, 0);
      simStep(0.05);
      await interactWith('lagoon', {
        label: 'Interact: Stillwater Lagoon',
        expectCue: 'lagoon',
        verify: () => codex.milestones.has('lagoon') || 'Stillwater Lagoon milestone not recorded',
      });
      record('World: Stillwater Lagoon rings the sip', outside.lagoon.ring?.visible === true, '');

      // The real drive loop is still running with the lagoon near — sim one
      // real frame so the veil plumbing (proximity -> lagoon.update) runs with
      // the player standing next to the shore cup. A crash here fails the run.
      simStep(0.05);
      // Teleport back off the plains so the pristine-reset assertion is unaffected.
      controls.teleport(new THREE.Vector3(cup.x + 30, ctx.groundHeight ? ctx.groundHeight(cup.x + 30, cup.z) : cup.y, cup.z), -Math.PI / 2, 0);
      simStep(0.05);
    }

    // Dynamic Frontier Wonders: Obsidian Monolith awakening & Prism Geyser updraft launch
    if (ctx.frontier) {
      const mp = ctx.frontier.monolithPos;
      const mStandX = mp.x - 6.5;
      const mStandY = ctx.groundHeight ? ctx.groundHeight(mStandX, mp.z) : 0;
      controls.teleport(new THREE.Vector3(mStandX, mStandY, mp.z), -Math.PI / 2, 0.25);
      simStep(0.05);
      await interactWith('obsidianMonolith', {
        verify: () => (ctx.frontier.awakened && codex.logs.has('monolith') && codex.milestones.has('monolith')) || 'Obsidian Monolith did not awaken',
      });

      const g0 = ctx.frontier.geysers[0];
      if (g0) {
        controls.teleport(new THREE.Vector3(g0.x, g0.y + 0.1, g0.z), 0, 0);
        simStep(0.05);
        record('World: Prism Thermal Geyser launches Exo-Suit skyward', controls.vy > 10 && codex.milestones.has('geyser'), `vy=${controls.vy.toFixed(1)}`);
        controls.teleport(new THREE.Vector3(g0.x + 12, ctx.groundHeight ? ctx.groundHeight(g0.x + 12, g0.z) : 0, g0.z), 0, 0);
        simStep(0.05);
      }

      if (ctx.frontier.observatoryPos) {
        const op = ctx.frontier.observatoryPos;
        const oStandX = op.x + 3.4;
        const oStandY = ctx.groundHeight ? ctx.groundHeight(oStandX, op.z) : 0;
        controls.teleport(new THREE.Vector3(oStandX, oStandY, op.z), Math.PI / 2, 0.12);
        simStep(0.05);
        await interactWith('sunkenObservatory', {
          verify: () => (ctx.frontier.observatoryAwake && codex.logs.has('observatory') && codex.milestones.has('observatory')) || 'Sunken Observatory astrolabe did not sync',
        });
      }
      if (ctx.biomes?.wreckSalvagePos) {
        const wreck = ctx.biomes.wreck;
        const approach = (x, z, pitch) => {
          const start = wreck.localToWorld(new THREE.Vector3(x, 0, z));
          start.y = controls.floorAt(start.x, start.z);
          controls.teleport(start, wreck.rotation.y, pitch);
          controls.keys.add('KeyW');
          for (let i = 0; i < 80; i++) simStep(0.05);
          controls.keys.delete('KeyW');
          return wreck.worldToLocal(controls.pos.clone());
        };
        const bow = approach(13, 8.5, 0);
        record('Albatross: walking into the tilted bow stops at the plating',
          bow.z > 3.4 && bow.z < 4.6 && bow.y < 1.5 && controls.canStandAt(...controls.pos.toArray()), bow.toArray().join(', '));
        const wp = ctx.biomes.wreckSalvagePos;
        const pod = approach(4.5, 14, -0.5);
        record('Albatross: walk up the apron to the recorder', controls.pos.distanceTo(wp) < 2
          && pod.z > 6 && controls.canStandAt(...controls.pos.toArray()), pod.toArray().join(', '));
        await interactWith('wreckSalvage', {
          verify: () => ctx.biomes._wreckLooted || 'KSS Albatross salvage pod did not claim',
        });
      }
    }

    // The Dusk Gate — a standing-stone gate on the far western plains,
    // distinct from the Hollow Spire (a broken tower) and the Driftstones (a
    // ring of stones): a lone lintel over an open way. A derived landmark — the
    // gate shimmers with proximity, never a stored hold — and a fresh
    // expedition drops only the one-shot ring and the glow.
    await verifySurfaceLandmark({
      landmark: 'gate', standDx: 4.8, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Dusk Gate is dark before ringing', !outside.gate.ring?.visible, '');
      },
      interact: { id: 'duskgate', label: 'Interact: Dusk Gate', cue: 'duskgate', milestone: 'duskgate', unrecorded: 'Dusk Gate milestone not recorded' },
      run: async () => {
        record('World: Dusk Gate rings on opening', outside.gate.ring?.visible === true, '');

        // Audio: the warm triad engages through the real sound.update path and
        // fades when the way is quiet — the same contract as the driftstones, but
        // a low warm voice.
        await verifyLandmarkHum(outside.gate, {
          key: 'gate', hum: 'gateHum', max: 0.11, dy: 2.4, dist: 8,
          engage: 'Audio: Dusk Gate triad engages while the way reads', missing: 'triad did not engage',
          fade: 'Audio: Dusk Gate triad fades when the way is quiet', stayed: 'triad stayed engaged',
          error: 'Audio: Dusk Gate triad never throws',
        });
        // The real drive loop is still running with the gate near — sim one
        // real frame so the hum plumbing (proximity -> sound.update) runs with the
        // player standing next to the way. A crash here fails the run.
        simStep(0.05);
      },
    });

    // The Wayside Shelter — a lean-to roadside rest on the eastern shoulder of
    // the road between the Signal Ridge beacon and the Choir Spire, distinct
    // from the beacon (a live spire) and the Meridian Lens (an instrument): a
    // small lived-in rest on the road. A derived landmark — the lantern breathes
    // with proximity, never a stored hold — and a fresh expedition drops only
    // the one-shot ring and the glow.
    await verifySurfaceLandmark({
      landmark: 'shelter', standDx: 4.8, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Wayside Shelter is dark before resting', !outside.shelter.ring?.visible, '');
      },
      interact: { id: 'shelter', label: 'Interact: Wayside Shelter', cue: 'shelter', milestone: 'shelter', unrecorded: 'Wayside Shelter milestone not recorded' },
      run: async () => {
        record('World: Wayside Shelter rings the rest', outside.shelter.ring?.visible === true, '');

        // Audio: the lantern glow engages through the real sound.update path and
        // fades when the rest is quiet — the same contract as the Dusk Gate, but
        // a small warm lamp voice.
        await verifyLandmarkHum(outside.shelter, {
          key: 'shelter', hum: 'shelterHum', max: 0.09, dy: 2.3, dist: 8,
          engage: 'Audio: Wayside Shelter glow engages while the rest reads', missing: 'glow did not engage',
          fade: 'Audio: Wayside Shelter glow fades when the rest is quiet', stayed: 'glow stayed engaged',
          error: 'Audio: Wayside Shelter glow never throws',
        });
        // The real drive loop is still running with the rest near — sim one
        // real frame so the hum plumbing (proximity -> sound.update) runs with the
        // player standing next to the rest. A crash here fails the run.
        simStep(0.05);
      },
    });


    // The Dry Well — a stone-lined surveyor's well in the lee of Mining Camp 04,
    // distinct from the Shelter (a warm lamp) and the Gate (a waymark): a cold,
    // dry water source. A derived landmark — the dais rim breathes with proximity,
    // never a stored hold — and a fresh expedition drops only the one-shot ring
    // and the veil.
    await verifySurfaceLandmark({
      landmark: 'well', standDx: 4.8, yaw: -Math.PI / 2, backDx: 30,
      pre: async () => {
        record('World: Dry Well is dark before looking', !outside.well.ring?.visible, '');
      },
      interact: { id: 'well', label: 'Interact: Dry Well', cue: 'well', milestone: 'well', unrecorded: 'Dry Well milestone not recorded' },
      run: async () => {
        record('World: Dry Well rings the look', outside.well.ring?.visible === true, '');

        // Audio: the hollow drone engages through the real sound.update path and
        // fades when the well is quiet — the same contract as the Wayside Shelter,
        // but a colder hollow voice.
        await verifyLandmarkHum(outside.well, {
          key: 'well', hum: 'wellHum', max: 0.09, dy: 2.6, dist: 8,
          engage: 'Audio: Dry Well drone engages while the well reads', missing: 'drone did not engage',
          fade: 'Audio: Dry Well drone fades when the well is quiet', stayed: 'drone stayed engaged',
          error: 'Audio: Dry Well drone never throws',
        });
        // The real drive loop is still running with the well near — sim one real
        // frame so the hum plumbing (proximity -> sound.update) runs with the
        // player standing next to the well. A crash here fails the run.
        simStep(0.05);
      },
    });

    // The Pale Crag — a leaning pale slab of rock on the eastern shoulder of the
    // road, distinct from the Shelter (a warm lamp) and the Dry Well (a cold
    // shaft): a single pale cliff face with a glassy rose seam. A derived
    // landmark — the seam breathes with proximity, never a stored hold — and a
    // fresh expedition drops only the one-shot ring, the seam glow and the veil.
    await verifySurfaceLandmark({
      landmark: 'crag', standDx: 4.2, yaw: -Math.PI / 2, backDx: 34,
      pre: async () => {
        record('World: Pale Crag is dark before reading', !outside.crag.ring?.visible, '');
      },
      interact: { id: 'crag', label: 'Interact: Pale Crag', cue: 'crag', milestone: 'crag', unrecorded: 'Pale Crag milestone not recorded' },
      run: async () => {
        record('World: Pale Crag rings the read', outside.crag.ring?.visible === true, '');

        // Audio: the rose shimmer engages through the real sound.update path and
        // fades when the crag is quiet — the same contract as the shelter and
        // well hums, but a lighter rose voice.
        await verifyLandmarkHum(outside.crag, {
          key: 'crag', hum: 'cragHum', max: 0.07, dy: 2.4, dist: 8,
          engage: 'Audio: Pale Crag shimmer engages while the crag reads', missing: 'shimmer did not engage',
          fade: 'Audio: Pale Crag shimmer fades when the crag is quiet', stayed: 'shimmer stayed engaged',
          error: 'Audio: Pale Crag shimmer never throws',
        });
        // The real drive loop is still running with the crag near — sim one real
        // frame so the hum plumbing (proximity -> sound.update) runs with the
        // player standing next to the crag. A crash here fails the run.
        simStep(0.05);
      },
    });

    // ════════════════════════════════════════════════════════════════════════=
    // A2. AMBER CAIRN — derived roadside landmark, read-once, never armed
    // ════════════════════════════════════════════════════════════════════════=
    // The Amber Cairn is a leaning stack of flat basalt slabs on the eastern
    // shoulder of the road, distinct from the Shelter (a warm lamp) and the
    // Dry Well (a cold shaft): a dark cairn with a single amber light. A derived
    // landmark — the seam breathes with proximity, never a stored hold — and a
    // fresh expedition only drops the one-shot ring, the seam glow and the veil.
    await verifySurfaceLandmark({
      landmark: 'cairn', standDx: 4.6, yaw: -Math.PI / 2, backDx: 34,
      pre: async () => {
        record('World: Amber Cairn is dark before reading', !outside.cairn.ring?.visible, '');
      },
      interact: { id: 'cairn', label: 'Interact: Amber Cairn', cue: 'cairn', milestone: 'cairn', unrecorded: 'Amber Cairn milestone not recorded' },
      run: async () => {
        record('World: Amber Cairn rings the read', outside.cairn.ring?.visible === true, '');

        // Audio: the amber shimmer engages through the real sound.update path and
        // fades when the cairn is quiet — the same contract as the crag, a
        // warmer voice.
        await verifyLandmarkHum(outside.cairn, {
          key: 'cairn', hum: 'cairnHum', max: 0.07, dy: 2.2, dist: 8,
          engage: 'Audio: Amber Cairn chime shimmer engages while the cairn reads', missing: 'shimmer did not engage',
          fade: 'Audio: Amber Cairn chime shimmer fades when the cairn is quiet', stayed: 'shimmer stayed engaged',
          error: 'Audio: Amber Cairn chime shimmer never throws',
        });
        // The real drive loop is still running with the cairn near — sim one real
        // frame so the hum plumbing (proximity -> sound.update) runs with the
        // player standing next to the cairn. A crash here fails the run.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2b. THE GALE HORN — derived landmark that blows the wind, ring-once
    // ────────────────────────────────────────────────────────────────────────
    // The Gale Horn is a weather-worn standing horn on the far western plains,
    // distinct from the Driftstones (a ring of nine stones), the Dusk Gate
    // (a standing-stone waymark) and the Hollow Spire (a derelict tower): one
    // horn that sends the gale out across the plains — the one landmark that
    // blows the wind itself. A derived landmark — the lip breathes with
    // proximity, never a stored hold — and a fresh expedition only drops the
    // one-shot ring and the lip glow, the gust settles on its own clock.
    await verifySurfaceLandmark({
      landmark: 'horn', standDx: 4.6, yaw: -Math.PI / 2, backDx: 34,
      pre: async () => {
        record('World: Gale Horn is dark before ringing', !outside.horn.ring?.visible, '');
      },
      interact: { id: 'horn', label: 'Interact: Gale Horn', cue: 'horn', milestone: 'horn', unrecorded: 'Gale Horn milestone not recorded' },
      run: async () => {
        record('World: Gale Horn rings the gale', outside.horn.ring?.visible === true, '');
        // The gust: the dust drift swells for a beat off the lip — the one
        // landmark that blows the wind itself. A held-down gust through the
        // real life.update path is the behavioral contract.
        record('World: Gale Horn swells the wind drift', (life?.windSwellT ?? 0) > 0, life?.windSwellT ? `swell=${life.windSwellT.toFixed(1)}s` : 'no swell');

        // Audio: the airy swell engages through the real sound.update path and
        // fades when the horn is quiet — the same contract as the dial, a low
        // warmer voice.
        await verifyLandmarkHum(outside.horn, {
          key: 'horn', hum: 'hornHum', max: 0.09, dy: 2.4, dist: 8,
          engage: 'Audio: Gale Horn swell engages while the horn reads', missing: 'swell did not engage',
          fade: 'Audio: Gale Horn swell fades when the horn is quiet', stayed: 'swell stayed engaged',
          error: 'Audio: Gale Horn swell never throws',
        });
        // The real drive loop is still running with the horn near — sim one real
        // frame so the hum plumbing (proximity -> sound.update) and the wind
        // swell (the gust) run in the same loop. A crash here fails the run.
        simStep(0.05);
        // The gust must settle on its own clock — a fresh expedition cancels
        // any in-flight swell, but the swell itself is transient and self-
        // expiring. Await the settle so the pristine-reset assertion sees the
        // drift quiet without anyone calling reset early.
        const settleFrom = life?.windSwellT ?? 0;
        if (settleFrom > 0) {
          let tries = 0;
          while ((life?.windSwellT ?? 0) > 0.001 && tries < 240) { simStep(1 / 60); tries++; }
          record('World: Gale Horn gust settles', (life?.windSwellT ?? 0) <= 0.001, `tries=${tries}`);
        }
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2c. THE WINDHARP — the landmark the wind plays, play-once
    // ────────────────────────────────────────────────────────────────────────
    // The Windharp is a stand of tuned reeds on the far northwest rim: two
    // leaning basalt arms carrying a crossbar, and six slim emissive reeds that
    // bow and hum as the gale sweeps past — the one landmark the wind itself
    // plays, distinct from the Gale Horn (which blows the wind), the Driftstones
    // (nine stones reading the circle) and the Windvane (a ridge weather
    // instrument). A derived landmark — the reeds breathe with proximity and
    // bow with the gale, never stored, never reset by the player.
    await verifySurfaceLandmark({
      landmark: 'harp', standDx: 4.6, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Windharp is dark before playing', !outside.harp.ring?.visible, '');
      },
      interact: { id: 'harp', label: 'Interact: Windharp', cue: 'harp', milestone: 'harp', unrecorded: 'Windharp milestone not recorded' },
      run: async () => {
        record('World: Windharp rings the reeds', outside.harp.ring?.visible === true, '');
        // The reeds sing: a fresh gust must bow and brighten them through the
        // real update path — the one landmark the wind plays itself.
        const beforeBow = outside.harp.reeds?.[0]?.mesh?.rotation.x ?? 0;
        life?.swellWind?.(3.5);
        simStep(1 / 60);
        for (let i = 0; i < 30; i++) { simStep(1 / 60); }
        const bowed = outside.harp.reeds?.[0]?.mesh?.rotation.x ?? 0;
        const veilOn = outside.harp.rimMat?.opacity ?? 0;
        record(
          'World: Windharp bows and sings with the gale',
          Math.abs(bowed) > Math.abs(beforeBow) + 0.1 && veilOn > 0.12,
          `bow=${bowed.toFixed(3)} veil=${veilOn.toFixed(3)}`,
        );
        // Audio: the stacked-reed hum engages with the gale — the one landmark
        // that sings louder as the wind sweeps the rim.
        try {
          await ensureAudioRunning();
          const h = outside.harp;
          const swell = life?.windSwellT ?? 0;
          sound?.update?.({
            zone: 'outdoors',
            camera,
            harp: { x: h.x, y: h.y + 2.4, z: h.z, active: true, dist: 8, swell },
            spaceMix: 0,
          });
          const after = sound?.harpHum;
          record(
            'Audio: Windharp hum swells with the gale',
            Boolean(after && after.gain > 0),
            after ? `gain=${after.gain.toFixed(3)} · dist=${after.dist}` : 'hum did not engage',
          );
        } catch (err) {
          record('Audio: Windharp hum never throws', false, String(err?.message || err));
        }
        // The gust must settle on its own clock — a fresh expedition cancels any
        // in-flight swell, but the swell itself is transient and self-expiring.
        // Await the settle so the pristine-reset assertion sees the rim quiet.
        const settleFrom = life?.windSwellT ?? 0;
        if (settleFrom > 0) {
          let tries = 0;
          while ((life?.windSwellT ?? 0) > 0.001 && tries < 240) { simStep(1 / 60); tries++; }
          record('World: Windharp gust settles', (life?.windSwellT ?? 0) <= 0.001, `tries=${tries}`);
        }
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2d. THE DUST BELL — derived landmark that exhales, tap-once
    // ────────────────────────────────────────────────────────────────────────
    // The Dust Bell is a shallow deflation basin on the open western plains:
    // a sunken bowl of dark fine sand ringed by small stones, with a single
    // flat-topped tap stone at its centre. The one landmark the wind gathers —
    // a tap of the bore exhales the fine dust back out across the plains. A
    // derived landmark — the rim and tap stone breathe with proximity, never
    // a stored hold — and a fresh expedition only drops the ring, the glow
    // and the puff.
    await verifySurfaceLandmark({
      landmark: 'bell', standDx: 4.6, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Dust Bell is dark before tapping', !outside.bell.ring?.visible && !outside.bell.motes?.some((m) => m.visible), '');
      },
      interact: { id: 'bell', label: 'Interact: Dust Bell', cue: 'dustbell', milestone: 'dustbell', unrecorded: 'Dust Bell milestone not recorded' },
      run: async () => {
        record('World: Dust Bell rings on a tap', outside.bell.ring?.visible === true, '');
        record(
          'World: Dust Bell exhales the fine dust',
          outside.bell.motes?.some((m) => m.visible) ?? false,
          `visible=${outside.bell.motes?.filter((m) => m.visible).length ?? 0}/${outside.bell.motes?.length ?? 0}`,
        );
        // The exhale must settle on its own clock — the motes rise, drift and
        // settle without any reset call, so the pristine-reset assertion sees
        // the basin quiet without anyone calling reset early.
        let tries = 0;
        while (outside.bell.motes?.some((m) => m.visible) && tries < 200) { simStep(1 / 60); tries++; }
        record('World: Dust Bell exhale settles', !outside.bell.motes?.some((m) => m.visible), `tries=${tries}`);
        // Audio: the low dusty drone engages through the real sound.update path
        // with the player standing next to the basin.
        await verifyLandmarkHum(outside.bell, {
          key: 'bell', hum: 'bellHum', max: 0.06, dy: 1.3, dist: 8,
          engage: 'Audio: Dust Bell hum engages while the basin reads', missing: 'hum did not engage',
          error: 'Audio: Dust Bell hum never throws',
        });
        // The real drive loop is still running with the basin near — sim one
        // real frame so the hum plumbing and the mote animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2e. THE HEARTH — the frontier's own warmth, derived landmark, stoke-once
    // ────────────────────────────────────────────────────────────────────────
    // The Hearth is a cold fire ring on the open western plains: a ring of
    // dark basalt stones around a dark ember bed, with slim emissive flame
    // tongues that flicker on the frame clock as you near and a one-shot
    // ember burst when you stoke the fire. It is the one landmark the
    // frontier never had — nothing burns. A derived landmark: the bed and the
    // tongues breathe with proximity, never stored, never reset by the player.
    await verifySurfaceLandmark({
      landmark: 'hearth', standDx: 4.6, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Hearth is dark before stoking', !outside.hearth.ring?.visible && !outside.hearth.motes?.some((m) => m.visible), '');
      },
      interact: { id: 'hearth', label: 'Interact: Hearth', cue: 'hearth', milestone: 'hearth', unrecorded: 'Hearth milestone not recorded' },
      run: async () => {
        record('World: Hearth rings the fire', outside.hearth.ring?.visible === true, '');
        record(
          'World: Hearth stokes the embers',
          outside.hearth.motes?.some((m) => m.visible) ?? false,
          `visible=${outside.hearth.motes?.filter((m) => m.visible).length ?? 0}/${outside.hearth.motes?.length ?? 0}`,
        );
        // The burst must settle on its own clock — the embers rise, drift and
        // settle without any reset call, so the pristine-reset assertion sees
        // the ring quiet without anyone calling reset early.
        let tries = 0;
        while (outside.hearth.motes?.some((m) => m.visible) && tries < 200) { simStep(1 / 60); tries++; }
        record('World: Hearth stoke settles', !outside.hearth.motes?.some((m) => m.visible), `tries=${tries}`);
        // Audio: the low warm drone engages through the real sound.update path
        // with the player standing next to the ring.
        await verifyLandmarkHum(outside.hearth, {
          key: 'hearth', hum: 'hearthHum', max: 0.06, dy: 1.05, dist: 8,
          engage: 'Audio: Hearth hum engages while the ring reads', missing: 'hum did not engage',
          error: 'Audio: Hearth hum never throws',
        });
        // The real drive loop is still running with the ring near — sim one
        // real frame so the hum plumbing and the ember animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2f. THE SUNSTALK — the frontier's only living thing, derived landmark, pinch-once
    // ────────────────────────────────────────────────────────────────────────
    // The Sunstalk is a living bloom on the open western plains: a leaning
    // stalk with a seven-petal bloom that opens as you near and a one-shot
    // pollen burst when you pinch it. It is the one landmark the frontier
    // never had — nothing alive. A derived landmark: the bloom opens with
    // proximity on its own clock, the pollen rises only on a pinch, never
    // reset by the player.
    await verifySurfaceLandmark({
      landmark: 'sunstalk', standDx: 4.6, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Sunstalk is pinched closed before the pinch', !outside.sunstalk.ring?.visible && !outside.sunstalk.motes?.some((m) => m.visible), '');
      },
      interact: { id: 'sunstalk', label: 'Interact: Sunstalk', cue: 'sunstalk', milestone: 'sunstalk', unrecorded: 'Sunstalk milestone not recorded' },
      run: async () => {
        record('World: Sunstalk rings the bloom', outside.sunstalk.ring?.visible === true, '');
        record(
          'World: Sunstalk bursts the pollen',
          outside.sunstalk.motes?.some((m) => m.visible) ?? false,
          `visible=${outside.sunstalk.motes?.filter((m) => m.visible).length ?? 0}/${outside.sunstalk.motes?.length ?? 0}`,
        );
        // The burst must settle on its own clock — the motes rise, drift and
        // settle without any reset call, so the pristine-reset assertion sees
        // the ring quiet without anyone calling reset early.
        let tries = 0;
        while (outside.sunstalk.motes?.some((m) => m.visible) && tries < 200) { simStep(1 / 60); tries++; }
        record('World: Sunstalk pinch settles', !outside.sunstalk.motes?.some((m) => m.visible), `tries=${tries}`);
        // Audio: the soft high shimmer engages through the real sound.update
        // path with the player standing next to the bloom.
        await verifyLandmarkHum(outside.sunstalk, {
          key: 'sunstalk', hum: 'sunstalkHum', max: 0.06, dy: 2.1, dist: 8,
          engage: 'Audio: Sunstalk hum engages while the bloom reads', missing: 'hum did not engage',
          error: 'Audio: Sunstalk hum never throws',
        });
        // The real drive loop is still running with the bloom near — sim one
        // real frame so the hum plumbing and the pollen animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2g. THE SURVEY KITE — a tall wind-kite, hoist-once, tail-settling
    // ────────────────────────────────────────────────────────────────────────
    // The Survey Kite is a derived, never-armed landmark: the canopy streams
    // with the wind on its own clock, the hoist fires once and the ring drops
    // with the lift. A regression here would only be caught by a human
    // standing beside the kite — assert the wiring, the real gaze-path
    // interact trigger, the lift, the tail settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'kite', standDx: 4.8, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Survey Kite is at rest before the hoist', !outside.kite.ring?.visible, '');
      },
      interact: { id: 'kite', label: 'Interact: Survey Kite', cue: 'kite', milestone: 'kite', unrecorded: 'Survey Kite milestone not recorded' },
      run: async () => {
        record('World: Survey Kite rings the mast', outside.kite.ring?.visible === true, '');
        record(
          'World: Survey Kite lifts the canopy',
          (outside.kite.canopyGroup?.position?.y ?? 0) > 4.78,
          `canopyY=${outside.kite.canopyGroup?.position?.y?.toFixed(2)}`,
        );
        // The hoist must settle on its own clock — the canopy returns and the
        // tail settles without any reset call, so the pristine-reset assertion
        // sees the kite at rest.
        let tries = 0;
        while ((outside.kite.ring?.visible || (outside.kite.canopyGroup?.position?.y ?? 0) > 4.78) && tries < 220) {
          simStep(1 / 60); tries++;
        }
        record('World: Survey Kite hoist settles', !outside.kite.ring?.visible && (outside.kite.canopyGroup?.position?.y ?? 0) <= 4.79, `tries=${tries}`);
        // Audio: the whistle engages through the real sound.update path with the
        // player standing next to the kite.
        try {
          await ensureAudioRunning();
          const k = outside.kite;
          sound?.update?.({
            zone: 'outdoors',
            camera,
            kite: { x: k.x, y: k.y + 4.62, z: k.z, active: true, dist: 8, swell: 0 },
            spaceMix: 0,
          });
          const after = sound?.kiteHum;
          record(
            'Audio: Survey Kite whistle engages while the kite reads',
            Boolean(after && after.gain > 0 && after.gain <= 0.075),
            after ? `gain=${after.gain.toFixed(3)} · dist=${after.dist}` : 'whistle did not engage',
          );
        } catch (err) {
          record('Audio: Survey Kite whistle never throws', false, String(err?.message || err));
        }
        // The real drive loop is still running with the kite near — sim one real
        // frame so the hum plumbing and the lift animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2h. THE STARWELL — a celestial basin, look-once, stars-settling
    // ────────────────────────────────────────────────────────────────────────
    // The Starwell is a derived, never-armed landmark: the quartz prisms and
    // the sky pool breathe on their own clock, the look fires once and the
    // burst settles. A regression here would only be caught by a human
    // looking into the well — assert the wiring, the real gaze-path
    // interact trigger, the burst, the settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'starwell', standDx: 4.8, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Starwell is at rest before the look', !outside.starwell.ring?.visible, '');
      },
      interact: { id: 'starwell', label: 'Interact: Starwell', cue: 'starwell', milestone: 'starwell', unrecorded: 'Starwell milestone not recorded' },
      run: async () => {
        record('World: Starwell rings the basin', outside.starwell.ring?.visible === true, '');
        record(
          'World: Starwell bursts the sky',
          outside.starwell.motes?.some((m) => m.visible) === true,
          `motes=${outside.starwell.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        // The look must settle on its own clock — the ring drops and the motes
        // settle without any reset call, so the pristine-reset assertion sees
        // the well at rest.
        let tries = 0;
        while ((outside.starwell.ring?.visible || outside.starwell.motes?.some((m) => m.visible)) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Starwell look settles',
          !outside.starwell.ring?.visible && !outside.starwell.motes?.some((m) => m.visible),
          `tries=${tries}`,
        );
        // The reset must tear the well back down — force a live burst, then
        // reset and require the ring, the motes and the veil to all be back at rest.
        outside.starwell.pulse();
        simStep(0.03);
        record(
          'World: Starwell burst is live before the reset',
          outside.starwell.motes?.some((m) => m.visible) === true,
          `motes=${outside.starwell.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        outside.starwell.reset();
        record(
          'World: Starwell resets dark and quiet',
          !outside.starwell.ring?.visible
            && !outside.starwell.motes?.some((m) => m.visible)
            && (outside.starwell.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.starwell.haloMat?.opacity ?? 0.10) - 0.10) < 0.001,
          'well not back at rest after reset',
        );
        // Audio: the shimmer engages through the real sound.update path with
        // the player standing next to the well.
        await verifyLandmarkHum(outside.starwell, {
          key: 'starwell', hum: 'starwellHum', max: 0.07, dy: 0.85, dist: 8,
          engage: 'Audio: Starwell shimmer engages while the well reads', missing: 'shimmer did not engage',
          error: 'Audio: Starwell shimmer never throws',
        });
        // The real drive loop is still running with the well near — sim one real
        // frame so the hum plumbing and the burst animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2i. THE HOURGLASS — derived measuring instrument, read-once, ticks-on
    // ────────────────────────────────────────────────────────────────────────
    // The Hourglass is a derived, never-armed instrument: the sand brightens
    // with proximity, the stream ticks on the frame clock, and the read fires
    // once. A regression here would only be caught by a human looking at the
    // glass — assert the wiring, the real gaze-path interact trigger, the
    // burst, the settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'hourglass', standDx: 4.8, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Hourglass is at rest before the read', !outside.hourglass.ring?.visible, '');
      },
      interact: { id: 'hourglass', label: 'Interact: Hourglass', cue: 'hourglass', milestone: 'hourglass', unrecorded: 'Hourglass milestone not recorded' },
      run: async () => {
        record('World: Hourglass rings the glass', outside.hourglass.ring?.visible === true, '');
        record(
          'World: Hourglass bursts the sand',
          outside.hourglass.motes?.some((m) => m.visible) === true,
          `motes=${outside.hourglass.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        // The read must settle on its own clock — the ring drops and the motes
        // settle without any reset call, so the pristine-reset assertion sees
        // the instrument at rest.
        let tries = 0;
        while ((outside.hourglass.ring?.visible || outside.hourglass.motes?.some((m) => m.visible)) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Hourglass read settles',
          !outside.hourglass.ring?.visible && !outside.hourglass.motes?.some((m) => m.visible),
          `tries=${tries}`,
        );
        // The reset must tear the instrument back down — force a live burst,
        // then reset and require the ring, the motes and the halo to all be
        // back at rest.
        outside.hourglass.pulse();
        simStep(0.03);
        record(
          'World: Hourglass burst is live before the reset',
          outside.hourglass.motes?.some((m) => m.visible) === true,
          `motes=${outside.hourglass.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        outside.hourglass.reset();
        record(
          'World: Hourglass resets dark and quiet',
          !outside.hourglass.ring?.visible
            && !outside.hourglass.motes?.some((m) => m.visible)
            && (outside.hourglass.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.hourglass.haloMat?.opacity ?? 0.10) - 0.10) < 0.001,
          'instrument not back at rest after reset',
        );
        // Audio: the shimmer engages through the real sound.update path with
        // the player standing next to the instrument.
        await verifyLandmarkHum(outside.hourglass, {
          key: 'hourglass', hum: 'hourglassHum', max: 0.058, dy: 1.55, dist: 8,
          engage: 'Audio: Hourglass shimmer engages while the instrument reads', missing: 'shimmer did not engage',
          error: 'Audio: Hourglass shimmer never throws',
        });
        // The real drive loop is still running with the instrument near — sim
        // one real frame so the hum plumbing and the read animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2k. THE SAGE TREE — derived living landmark, read-once, sways-on-clock
    // ────────────────────────────────────────────────────────────────────────
    // The Sage Tree is a derived, never-armed landmark: the crown breathes
    // with proximity and sways on its own clock, the stir fires once and the
    // survey logs it once. A regression here would only be caught by a human
    // looking at the canopy — assert the wiring, the real gaze-path interact
    // trigger, the burst, the settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'sagetree', standDx: 5.4, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Sage Tree is at rest before the stir', !outside.sagetree.ring?.visible, '');
      },
      interact: { id: 'sagetree', label: 'Interact: Sage Tree', cue: 'sagetree', milestone: 'sagetree', unrecorded: 'Sage Tree milestone not recorded' },
      run: async () => {
        record('World: Sage Tree rings the crown', outside.sagetree.ring?.visible === true, '');
        record(
          'World: Sage Tree bursts the leaves',
          outside.sagetree.motes?.some((m) => m.visible) === true,
          `motes=${outside.sagetree.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        // The stir must settle on its own clock — the ring drops and the motes
        // settle without any reset call, so the pristine-reset assertion sees
        // the tree at rest.
        let tries = 0;
        while ((outside.sagetree.ring?.visible || outside.sagetree.motes?.some((m) => m.visible)) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Sage Tree stir settles',
          !outside.sagetree.ring?.visible && !outside.sagetree.motes?.some((m) => m.visible),
          `tries=${tries}`,
        );
        // The reset must tear the tree back down — force a live burst,
        // then reset and require the ring, the motes and the halo to all be
        // back at rest.
        outside.sagetree.pulse();
        simStep(0.03);
        record(
          'World: Sage Tree burst is live before the reset',
          outside.sagetree.motes?.some((m) => m.visible) === true,
          `motes=${outside.sagetree.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        outside.sagetree.reset();
        record(
          'World: Sage Tree resets dark and quiet',
          !outside.sagetree.ring?.visible
            && !outside.sagetree.motes?.some((m) => m.visible)
            && (outside.sagetree.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.sagetree.haloMat?.opacity ?? 0.08) - 0.08) < 0.001,
          'tree not back at rest after reset',
        );
        // Audio: the shimmer engages through the real sound.update path with
        // the player standing next to the tree.
        await verifyLandmarkHum(outside.sagetree, {
          key: 'sagetree', hum: 'sagetreeHum', max: 0.055, dy: 5.4, dist: 8,
          engage: 'Audio: Sage Tree shimmer engages while the tree reads', missing: 'shimmer did not engage',
          error: 'Audio: Sage Tree shimmer never throws',
        });
        // The real drive loop is still running with the tree near — sim
        // one real frame so the hum plumbing and the stir animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2m. THE GLOWCAP RING — derived night-light, ring-on-wake, settle-on-clock
    // ────────────────────────────────────────────────────────────────────────
    // The Glowcap Ring is a derived, never-armed landmark: the caps flare
    // with proximity, the wake fires once and the survey logs it once. A
    // regression here would only be caught by a human looking at the ring —
    // assert the wiring, the real gaze-path interact trigger, the burst, the
    // settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'glowcap', standDx: 5.4, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Glowcap Ring is at rest before the wake', !outside.glowcap.ring?.visible, '');
      },
      interact: { id: 'glowcap', label: 'Interact: Glowcap Ring', cue: 'glowcap', milestone: 'glowcap', unrecorded: 'Glowcap Ring milestone not recorded' },
      run: async () => {
        record('World: Glowcap Ring rings the caps', outside.glowcap.ring?.visible === true, '');
        record(
          'World: Glowcap Ring bursts the spore motes',
          outside.glowcap.motes?.some((m) => m.visible) === true,
          `motes=${outside.glowcap.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        // The wake must settle on its own clock — the ring drops and the motes
        // settle without any reset call, so the pristine-reset assertion sees
        // the ring at rest.
        let tries = 0;
        while ((outside.glowcap.ring?.visible || outside.glowcap.motes?.some((m) => m.visible)) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Glowcap Ring wake settles',
          !outside.glowcap.ring?.visible && !outside.glowcap.motes?.some((m) => m.visible),
          `tries=${tries}`,
        );
        // The reset must tear the ring back down — force a live burst,
        // then reset and require the ring, the motes and the halo to all be
        // back at rest.
        outside.glowcap.pulse();
        simStep(0.03);
        record(
          'World: Glowcap Ring burst is live before the reset',
          outside.glowcap.motes?.some((m) => m.visible) === true,
          `motes=${outside.glowcap.motes?.filter((m) => m.visible).length ?? 0}`,
        );
        outside.glowcap.reset();
        record(
          'World: Glowcap Ring resets dim and quiet',
          !outside.glowcap.ring?.visible
            && !outside.glowcap.motes?.some((m) => m.visible)
            && (outside.glowcap.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.glowcap.haloMat?.opacity ?? 0.10) - 0.10) < 0.001,
          'ring not back at rest after reset',
        );
        // Audio: the shimmer engages through the real sound.update path with
        // the player standing next to the ring.
        await verifyLandmarkHum(outside.glowcap, {
          key: 'glowcap', hum: 'glowcapHum', max: 0.055, dy: 1.15, dist: 8,
          engage: 'Audio: Glowcap Ring shimmer engages while the ring reads', missing: 'shimmer did not engage',
          error: 'Audio: Glowcap Ring shimmer never throws',
        });
        // The real drive loop is still running with the ring near — sim
        // one real frame so the hum plumbing and the wake animation run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2n. THE MOTH ROOST — derived living-at-air landmark, listen-once
    // ────────────────────────────────────────────────────────────────────────
    // The Moth Roost is a derived, never-armed landmark: the moths drift on
    // their own clock, the listen fires once and the survey logs it once. A
    // regression here would only be caught by a human looking at the roost —
    // assert the wiring, the real gaze-path interact trigger, the flare, the
    // settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'roost', standDx: 5.2, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Moth Roost is at rest before the listen', !outside.roost.ring?.visible, '');
      },
      interact: { id: 'roost', label: 'Interact: Moth Roost', cue: 'roost', milestone: 'roost', unrecorded: 'Moth Roost milestone not recorded' },
      run: async () => {
        record('World: Moth Roost flares the moths', outside.roost.ring?.visible === true, '');
        // The flare must settle on its own clock — moths fall back to dim
        // and quiet without any reset call, so the pristine-reset assertion
        // sees the roost at rest.
        let tries = 0;
        while ((outside.roost.ring?.visible) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Moth Roost flare settles',
          !outside.roost.ring?.visible,
          `tries=${tries}`,
        );
        // The reset must tear the roost back down — force a live flare,
        // then reset and require the ring, the halo and the rim veil to all
        // be back at rest.
        outside.roost.pulse();
        simStep(0.03);
        record(
          'World: Moth Roost flare is live before the reset',
          outside.roost.ring?.visible === true,
          '',
        );
        outside.roost.reset();
        record(
          'World: Moth Roost resets dim and quiet',
          !outside.roost.ring?.visible
            && (outside.roost.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.roost.haloMat?.opacity ?? 0.07) - 0.07) < 0.001,
          'roost not back at rest after reset',
        );
        // Audio: the shimmer engages through the real sound.update path with
        // the player standing next to the roost.
        await verifyLandmarkHum(outside.roost, {
          key: 'roost', hum: 'roostHum', max: 0.055, dy: 2.5, dist: 8,
          engage: 'Audio: Moth Roost shimmer engages while the roost reads', missing: 'shimmer did not engage',
          error: 'Audio: Moth Roost shimmer never throws',
        });
        // The real drive loop is still running with the roost near — sim
        // one real frame so the hum plumbing and the flutter run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2o. THE COMPASS — derived direction-keeping landmark, read-once
    // ────────────────────────────────────────────────────────────────────────
    // The Compass is a derived, never-armed landmark: the needle chases the
    // bearing home to the Outpost on every frame, the read fires once and
    // the survey logs it once. A regression here would only be caught by a
    // human looking at the needle — assert the wiring, the real gaze-path
    // interact trigger, the flare, the settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'compass', standDx: 5.2, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Compass is at rest before the read', !outside.compass.ring?.visible, '');
      },
      interact: { id: 'compass', label: 'Interact: Compass', cue: 'compass', milestone: 'compass', unrecorded: 'Compass milestone not recorded' },
      run: async () => {
        record('World: Compass read fires the ring', outside.compass.ring?.visible === true, '');
        // The flare must settle on its own clock — the ring drops and the
        // halo falls back to dim without any reset call, so the pristine
        // state check sees the compass at rest.
        let tries = 0;
        while ((outside.compass.ring?.visible) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Compass read settles',
          !outside.compass.ring?.visible,
          `tries=${tries}`,
        );
        // The reset must tear the compass back down — force a live flare,
        // then reset and require the ring, the halo and the rim veil to all
        // be back at rest.
        outside.compass.pulse();
        simStep(0.03);
        record(
          'World: Compass flare is live before the reset',
          outside.compass.ring?.visible === true,
          '',
        );
        outside.compass.reset();
        record(
          'World: Compass resets dim and quiet',
          !outside.compass.ring?.visible
            && (outside.compass.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.compass.haloMat?.opacity ?? 0.09) - 0.09) < 0.001,
          'compass not back at rest after reset',
        );
        // The needle must chase the bearing home to the Outpost — the live
        // direction this instrument exists for. Standing near the landmark,
        // it should not be pointing due south (a dead sway, not a bearing).
        const needleYaw = outside.compass.needle?.rotation?.y;
        record(
          'World: Compass needle points home',
          Number.isFinite(needleYaw)
            && Math.abs(needleYaw) > 0.05
            && Math.abs(needleYaw - Math.atan2(-outside.compass.x, -outside.compass.z)) < 0.6,
          `needleYaw=${needleYaw?.toFixed(2)}`,
        );
        // Audio: the brass read engages through the real sound.update path
        // with the player standing next to the compass.
        await verifyLandmarkHum(outside.compass, {
          key: 'compass', hum: 'compassHum', max: 0.058, dy: 3.3, dist: 8,
          engage: 'Audio: Compass brass read engages while the compass reads', missing: 'shimmer did not engage',
          error: 'Audio: Compass brass read never throws',
        });
        // The real drive loop is still running with the compass near — sim
        // one real frame so the hum plumbing and the needle chase run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2q. THE ORRERY — derived clockwork landmark, read-once, never armed
    // ────────────────────────────────────────────────────────────────────────
    // The Orrery is the frontier's own small sky — a derived, never-armed
    // landmark. The arms orbit on the frame clock, the sun breathes with
    // proximity and the read fires once and settles. A regression here would
    // only be caught by a human watching the planets sweep — assert the
    // wiring, the real gaze-path interact trigger, the ring, the settle and
    // the reset.
    await verifySurfaceLandmark({
      landmark: 'orrery', standDx: 5.2, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Orrery is at rest before the read', !outside.orrery.ring?.visible, '');
      },
      interact: { id: 'orrery', label: 'Interact: Orrery', cue: 'orrery', milestone: 'orrery', unrecorded: 'Orrery milestone not recorded' },
      run: async () => {
        record('World: Orrery read fires the ring', outside.orrery.ring?.visible === true, '');
        const survey = missions?.evaluate().chapters.find((ch) => ch.id === 'ch6');
        record('Campaign: early Orrery read logs while Chapter 6 stays locked',
          codex.milestones.has('orrery') && survey?.locked && !survey.done, '');
        // The read must settle on its own clock — the ring drops and the
        // halo falls back to dim without any reset call, so the pristine
        // state check sees the orrery at rest.
        let tries = 0;
        while ((outside.orrery.ring?.visible) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Orrery read settles',
          !outside.orrery.ring?.visible,
          `tries=${tries}`,
        );
        // The read gives the system a turn around: the first arm's yaw must
        // advance — a regression here would only be caught by a human
        // watching the planets sweep.
        const angleBefore = outside.orrery.arms?.[0]?.rotation?.y;
        outside.orrery.pulse();
        simStep(0.03);
        const angleAfter = outside.orrery.arms?.[0]?.rotation?.y;
        record(
          'World: Orrery read spins the arms',
          Number.isFinite(angleAfter) && angleAfter - angleBefore > 0.01,
          `Δyaw=${(angleAfter - angleBefore).toFixed(3)}`,
        );

        // The reset must tear the orrery back down — force a live flare,
        // then reset and require the ring, the halo and the rim veil to all
        // be back at rest.
        simStep(0.03);
        outside.orrery.reset();
        record(
          'World: Orrery resets dim and quiet',
          !outside.orrery.ring?.visible
            && (outside.orrery.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.orrery.haloMat?.opacity ?? 0.10) - 0.10) < 0.001,
          'orrery not back at rest after reset',
        );
        // The arms must be back at their rest angles after the reset.
        record(
          'World: Orrery arms settle onto rest',
          outside.orrery.arms?.every((a) => Number.isFinite(a.rotation?.y) && Math.abs(a.rotation.y - a.userData?.startAngle) < 0.001),
          'arms not at rest after reset',
        );
        // Audio: the clockwork breath engages through the real sound.update
        // path with the player standing next to the orrery.
        await verifyLandmarkHum(outside.orrery, {
          key: 'orrery', hum: 'orreryHum', max: 0.058, dy: 2.9, dist: 8,
          engage: 'Audio: Orrery clockwork breath engages while the orrery reads', missing: 'shimmer did not engage',
          error: 'Audio: Orrery clockwork breath never throws',
        });
        // The real drive loop is still running with the orrery near — sim
        // one real frame so the hum plumbing and the arms run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2r. THE LANTERN POST — derived night-lamp landmark, read-once, never armed
    // ────────────────────────────────────────────────────────────────────────
    // The Lantern Post is the frontier's own night lamp — a derived, never-
    // armed landmark. The lamp burns and flickers on the frame clock, the
    // read fires once and settles. A regression here would only be caught by
    // a human watching the lamp burn — assert the wiring, the real gaze-path
    // interact trigger, the ring, the settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'lanternpost', standDx: 5.2, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Lantern Post is at rest before the read', !outside.lanternpost.ring?.visible, '');
      },
      interact: { id: 'lanternpost', label: 'Interact: Lantern Post', cue: 'lanternpost', milestone: 'lanternpost', unrecorded: 'Lantern Post milestone not recorded' },
      run: async () => {
        record('World: Lantern Post read fires the ring', outside.lanternpost.ring?.visible === true, '');
        // The read must settle on its own clock — the ring drops and the
        // halo falls back to dim without any reset call, so the pristine
        // state check sees the post at rest.
        let tries = 0;
        while ((outside.lanternpost.ring?.visible) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Lantern Post read settles',
          !outside.lanternpost.ring?.visible,
          `tries=${tries}`,
        );
        // The read gives the lamp a flare: the halo brightens while the
        // flare is live. Assert the flare engaged, then let it settle.
        const haloBefore = outside.lanternpost.haloMat?.opacity ?? 0.14;
        outside.lanternpost.pulse();
        simStep(0.02);
        const haloFlare = outside.lanternpost.haloMat?.opacity ?? 0.14;
        record(
          'World: Lantern Post read flares the lamp',
          haloFlare > haloBefore + 0.1,
          `pre=${haloBefore.toFixed(3)} post=${haloFlare.toFixed(3)}`,
        );
        // Let the flare decay and the ring settle before the reset path.
        for (let i = 0; i < 90; i++) simStep(1 / 60);

        // The reset must tear the post back down — force a live flare,
        // then reset and require the ring, the halo and the rim veil to all
        // be back at rest.
        outside.lanternpost.reset();
        record(
          'World: Lantern Post resets dim and quiet',
          !outside.lanternpost.ring?.visible
            && (outside.lanternpost.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.lanternpost.haloMat?.opacity ?? 0.14) - 0.14) < 0.001,
          'lantern post not back at rest after reset',
        );
        // Audio: the lamp breath engages through the real sound.update
        // path with the player standing next to the post.
        await verifyLandmarkHum(outside.lanternpost, {
          key: 'lanternpost', hum: 'lanternpostHum', max: 0.055, dy: 3.6, dist: 8,
          engage: 'Audio: Lantern Post lamp glow engages while the post reads', missing: 'shimmer did not engage',
          error: 'Audio: Lantern Post lamp glow never throws',
        });
        // The real drive loop is still running with the post near — sim
        // one real frame so the hum plumbing and the lamp flicker run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2s. THE CHIME TREE — derived wind music, read-once, never armed
    // ────────────────────────────────────────────────────────────────────────
    // The Chime Tree is the frontier's own music — a derived, never-armed
    // landmark. The chimes swing on their own clock, the read fires once and
    // settles. A regression here would only be caught by a human watching the
    // chimes swing — assert the wiring, the real gaze-path interact trigger,
    // the ring, the settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'chimetree', standDx: 5.2, yaw: 0, backDx: 34,
      pre: async () => {
        record('World: Chime Tree is at rest before the read', !outside.chimetree.ring?.visible, '');
      },
      interact: { id: 'chimetree', label: 'Interact: Chime Tree', cue: 'chimetree', milestone: 'chimetree', unrecorded: 'Chime Tree milestone not recorded' },
      run: async () => {
        record('World: Chime Tree read fires the ring', outside.chimetree.ring?.visible === true, '');
        // The read must settle on its own clock — the ring drops and the
        // halo falls back to dim without any reset call, so the pristine
        // state check sees the tree at rest.
        let tries = 0;
        while ((outside.chimetree.ring?.visible) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Chime Tree read settles',
          !outside.chimetree.ring?.visible,
          `tries=${tries}`,
        );
        // The read gives the crown a flare: the halo brightens while the
        // flare is live. Assert the flare engaged, then let it settle.
        const haloBefore = outside.chimetree.haloMat?.opacity ?? 0.10;
        outside.chimetree.pulse();
        simStep(0.02);
        const haloFlare = outside.chimetree.haloMat?.opacity ?? 0.10;
        record(
          'World: Chime Tree read flares the chimes',
          haloFlare > haloBefore + 0.1,
          `pre=${haloBefore.toFixed(3)} post=${haloFlare.toFixed(3)}`,
        );
        // The flare must widen the swing: every chime pivot is still moving
        // after the flare starts.
        const sway = outside.chimetree.chimes.map((cp) => Math.abs(cp.pivot.rotation.z)).reduce((m, v) => Math.max(m, v), 0);
        record(
          'World: Chime Tree flare widens the swing',
          sway > 0.05,
          `max sway=${sway.toFixed(3)}`,
        );
        // Let the flare decay and the ring settle before the reset path.
        for (let i = 0; i < 90; i++) simStep(1 / 60);

        // The reset must tear the tree back down — force a live flare,
        // then reset and require the ring, the halo and the rim veil to all
        // be back at rest.
        outside.chimetree.reset();
        record(
          'World: Chime Tree resets dim and quiet',
          !outside.chimetree.ring?.visible
            && (outside.chimetree.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.chimetree.haloMat?.opacity ?? 0.10) - 0.10) < 0.001,
          'chime tree not back at rest after reset',
        );
        // Audio: the quartz breath engages through the real sound.update
        // path with the player standing next to the tree.
        await verifyLandmarkHum(outside.chimetree, {
          key: 'chimetree', hum: 'chimetreeHum', max: 0.058, dy: 3.85, dist: 8,
          engage: 'Audio: Chime Tree quartz breath engages while the tree reads', missing: 'shimmer did not engage',
          error: 'Audio: Chime Tree quartz breath never throws',
        });
        // The real drive loop is still running with the tree near — sim
        // one real frame so the hum plumbing and the swing run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A2t. THE FOSSIL RIBCAGE — derived deep time, read-once, never armed
    // ────────────────────────────────────────────────────────────────────────
    // The Fossil Ribcage is the frontier's own deep time — a derived,
    // never-armed landmark. The ribs breathe on their own clock, the read
    // fires once and sweeps the light down the skeleton rib by rib, then
    // settles back. A regression would only be caught by a human staring at
    // the rim — assert the wiring, the real gaze-path interact trigger, the
    // ring, the sweep, the settle and the reset.
    await verifySurfaceLandmark({
      landmark: 'ribcage', standDx: 4.4, yaw: 0, backDx: 36,
      pre: async () => {
        record('World: Fossil Ribcage is dark before the read', !outside.ribcage.ring?.visible, '');
      },
      interact: { id: 'ribcage', label: 'Interact: Fossil Ribcage', cue: 'ribcage', milestone: 'ribcage', unrecorded: 'Fossil Ribcage milestone not recorded' },
      run: async () => {
        record('World: Fossil Ribcage read fires the ring', outside.ribcage.ring?.visible === true, '');
        // The read sweeps the light down the spine — the light climbs rib
        // by rib — so one real frame after the trigger must light the first
        // rib while it stays dimmer than the lit middle ribs.
        simStep(0.05);
        const firstRib = outside.ribcage.ribs[0]?.mat?.emissive?.r ?? 0;
        record(
          'World: Fossil Ribcage read sweeps the ribs',
          firstRib > 0.5,
          `first rib emissive=${firstRib.toFixed(3)}`,
        );
        // The read must settle on its own clock — the ring drops on its own
        // clock without any reset call, so the pristine state check sees the
        // cage at rest.
        let tries = 0;
        while ((outside.ribcage.ring?.visible) && tries < 260) {
          simStep(1 / 60); tries++;
        }
        record(
          'World: Fossil Ribcage read settles',
          !outside.ribcage.ring?.visible,
          `tries=${tries}`,
        );
        // The flare gives the spine a warm light while it is live.
        outside.ribcage.pulse();
        simStep(0.02);
        const spineLit = outside.ribcage.spineMat?.emissive?.r ?? 0;
        record(
          'World: Fossil Ribcage flare warms the spine',
          spineLit > 0.35,
          `spine emissive=${spineLit.toFixed(3)}`,
        );
        // Settle the flare before the reset path.
        for (let i = 0; i < 90; i++) simStep(1 / 60);

        // The reset must tear the cage back down — force a live flare, then
        // reset and require the ring, halo and veil to be back at rest.
        outside.ribcage.reset();
        record(
          'World: Fossil Ribcage resets dim and quiet',
          !outside.ribcage.ring?.visible
            && (outside.ribcage.rimVeilMat?.opacity ?? 0.12) === 0.12
            && Math.abs((outside.ribcage.haloMat?.opacity ?? 0.10) - 0.10) < 0.001
            && outside.ribcage.ribs.every((r) => (r.mat?.emissive?.r ?? 0) <= 0.2),
          'fossil ribcage not back at rest after reset',
        );
        // Audio: the bone breath engages through the real sound.update path
        // with the player standing next to the cage.
        await verifyLandmarkHum(outside.ribcage, {
          key: 'ribcage', hum: 'ribcageHum', max: 0.056, dy: 2.6, dist: 8,
          engage: 'Audio: Fossil Ribcage bone breath engages while the cage reads', missing: 'shimmer did not engage',
          error: 'Audio: Fossil Ribcage bone breath never throws',
        });
        // The real drive loop is still running with the cage near — sim
        // one real frame so the hum plumbing and the rib glow run together.
        simStep(0.05);
      },
    });

    // ────────────────────────────────────────────────────────────────────────
    // A3. THE SUNDIAL — derived instrument, sun-tracking, read-once, never armed
    // ────────────────────────────────────────────────────────────────────────
    // The Sundial is the third instrument on the Signal Ridge: a flared dial
    // face carrying a gnomon that tracks the sun live. The gnomon and shadow
    // wedge are driven by the live sky, so the dial sweeps with the sun every
    // day — assert the tracking contract and the sun itself, then restore it.
    await verifySurfaceLandmark({
      landmark: 'dial', standDx: 4.4, yaw: -Math.PI / 2, backDx: 34,
      pre: async () => {
        record('World: Sundial is dark before logging', !outside.dial.ring?.visible, '');

        const sunBefore = ctx.settings?.sun ?? 0.3;
        const yawBefore = outside.dial.gnomon.rotation.y;
        // Deep noon — a very different azimuth and a full-intensity light — and
        // require the gnomon to track it and the shadow to stay sharp.
        ctx.settings.sun = 0.92;
        if (outside.setSun) outside.setSun(0.92);
        for (let i = 0; i < 60; i++) simStep(0.05);
        const yawAfter = outside.dial.gnomon.rotation.y;
        const shadowOpacity = outside.dial.shadow?.material?.opacity ?? 0;
        record(
          'World: Sundial gnomon tracks the sun',
          Math.abs(yawAfter - yawBefore) > 0.15,
          `Δyaw=${Math.abs(yawAfter - yawBefore).toFixed(2)}`,
        );
        record(
          'World: Sundial shadow is sharp at noon',
          shadowOpacity > 0.4,
          `opacity=${shadowOpacity.toFixed(2)}`,
        );
        // Restore the sky and let the gnomon settle back onto the real sun.
        ctx.settings.sun = sunBefore;
        if (outside.setSun) outside.setSun(sunBefore);
        for (let i = 0; i < 30; i++) simStep(0.05);

      },
      interact: { id: 'dial', label: 'Interact: Sundial', cue: 'dial', milestone: 'dial', unrecorded: 'Sundial milestone not recorded' },
      run: async () => {
        record('World: Sundial rings the log', outside.dial.ring?.visible === true, '');

        // Audio: the steady instrument shimmer engages through the real
        // sound.update path and fades when the dial is quiet — the same
        // contract as the other roadside landmarks.
        await verifyLandmarkHum(outside.dial, {
          key: 'dial', hum: 'dialHum', max: 0.06, dy: 2.9, dist: 8,
          engage: 'Audio: Sundial shimmer engages while the dial reads', missing: 'shimmer did not engage',
          fade: 'Audio: Sundial shimmer fades when the dial is quiet', stayed: 'shimmer stayed engaged',
          error: 'Audio: Sundial shimmer never throws',
        });
        // The real drive loop is still running with the dial near — sim one real
        // frame so the hum plumbing (proximity -> sound.update) runs with the
        // player standing next to the dial. A crash here fails the run.
        simStep(0.05);
      },
    });

    // ════════════════════════════════════════════════════════════════════════=
    // 2. SHEARWATER DECK 01 & DECK 02 — COMPLETE WALKTHROUGH (NO TELEPORTS!)
    // =========================================================================
    goTo('podPad');
    await waitFadeClear();
    controls.yaw = Math.PI / 2;
    controls.pitch = 0;
    simStep(0.02);
    const transitAct = actionFor();
    record('Transit: Pod -> Shearwater triggered via pad', transitAct?.label === 'TRANSIT', transitAct ? transitAct.label : 'none');

    // Audio: the transit cue must fire through the real pad-action path — the
    // exact thing a player triggers when they press E on the Pod pad. The
    // action starts the realm fade too, so the goTo() below is a no-op and the
    // shared waitFadeClear() waits for the action's own transition.
    const transitPlayed = [];
    let transitPristine = false;
    try {
      await ensureAudioRunning();
      if (sound && typeof sound.play === 'function') {
        const orig = sound.play;
        sound.play = (name, opts) => { transitPlayed.push(name); return orig.call(sound, name, opts); };
        transitPristine = true;
        transitAct?.run?.();
        record(
          'Audio: transit cue fires via the real pad action',
          transitPlayed.includes('transit'),
          transitPlayed.includes('transit') ? '' : `played=[${transitPlayed.join(', ')}]`,
        );
      } else {
        record('Audio: transit cue fires via the real pad action', false, 'sound unavailable');
      }
    } catch (err) {
      record('Audio: transit cue fires via the real pad action', false, String(err?.message || err));
    } finally {
      if (transitPristine) delete sound.play;
    }

    goTo('starship');
    await waitFadeClear();
    record('Arrival: aboard Shearwater Concourse', controls.zone === 'concourse' && controls.pos.y > 2990, `zone=${controls.zone}, y=${controls.pos.y.toFixed(1)}`);

    // Concourse transit pad + Grav-Orb + GULL-3 drone
    await walkRoute('Walk: Concourse -> Transit Pad', [[starship.pad.x + 0.5, starship.pad.z]], { expectZone: 'concourse', tol: 0.45 });
    const shipPadAct = actionFor();
    record('Action: Concourse Transit Pad ready', shipPadAct?.label === 'TRANSIT', shipPadAct ? shipPadAct.label : 'none');

    const shipOrb = orbs?.orbs.find((o) => o.id === 'orb-concourse');
    if (shipOrb) {
      orbs.resetOrb('orb-concourse');
      simStep(0.05);
      await walkRoute('Walk: Concourse -> Grav-Orb toy', [[shipOrb.home.x - 1.4, shipOrb.home.z + 1.0]], { expectZone: 'concourse', tol: 0.7 });
      await interactWith('orb-concourse', { verify: () => shipOrb.vel.length() > 3 || 'concourse orb did not launch' });
    } else {
      record('Toy: Concourse Grav-Orb present', false, 'shipOrb missing from speedrun context');
    }

    await walkRoute('Walk: Concourse -> GULL-3 Drone', [[3.5, 0]], { expectZone: 'concourse', tol: 1.5 });
    await greetDrone('gull');

    // Concourse -> Main Spine (Aft) — THE HALLWAY THAT WAS BLOCKED!
    await walkRoute(
      'Walk: Concourse -> Main Spine (Aft) full length',
      [[6.2, 0], [7.8, 0], [10.3, 0], [12.6, 0]],
      { expectZone: 'spineAft' },
    );

    // Main Spine (Aft) -> Wardroom & Galley
    await walkRoute(
      'Walk: Main Spine (Aft) -> Wardroom & Galley',
      [[10.3, 0], [10.3, -1.7], [8.6, -2.2]],
      { expectZone: 'wardroom' },
    );
    await interactWith('coffeeStation', { verify: () => life.coffeeMug.visible || 'coffee mug did not spawn' });
    // Leave the Wardroom for the Medbay (not adjacent, so zone culling hides the
    // mug) and come back: the brewed mug must reappear, not vanish for the rest
    // of the expedition.
    await walkRoute(
      'Walk: Wardroom -> Medbay',
      [[10.3, -1.7], [10.3, 0], [8.6, 0], [8.6, 2.1]],
      { expectZone: 'medbay', tol: 0.35 },
    );
    if (life.coffeeMug.visible) throw new Error('coffee mug should be culled while in the Medbay');
    await walkRoute(
      'Walk: Medbay -> Wardroom',
      [[8.6, 0], [10.3, 0], [10.3, -1.7], [8.6, -2.2]],
      { expectZone: 'wardroom', tol: 0.35 },
    );
    if (!life.coffeeMug.visible) throw new Error('coffee mug did not reappear after returning to the Wardroom');
    await walkRoute('Walk: Wardroom -> Food Printer', [[8.6, -3.7]], { expectZone: 'wardroom' });
    await interactWith('foodPrinter', { expectCue: 'print' });

    await walkRoute(
      'Walk: Wardroom -> Sky Run Arcade Cabinet',
      [[8.6, -1.8], [12.35, -1.8], [12.35, -3.74]],
      { expectZone: 'wardroom' },
    );
    await interactWith('wardroomArcade', {
      verify: () => (ctx.skyRun?.inStation && ctx.skyRun.mode === 'select') || 'wardroom arcade did not launch Sky Run',
    });
    ctx.skyRun?.closeFromStation?.();
    record('Arcade: Shearwater Wardroom cabinet steps back cleanly', !ctx.skyRun?.inStation && ctx.skyRun?.mode === 'title' && !controls.frozen);

    // Wardroom -> Main Spine (Aft) -> Medbay
    await walkRoute(
      'Walk: Wardroom -> Main Spine (Aft) -> Medbay',
      [[12.35, -1.8], [10.3, -1.7], [10.3, 0], [8.6, 0], [8.6, 2.1]],
      { expectZone: 'medbay', tol: 0.35 },
    );
    await interactWith('medBioscan', { verify: () => life.bioscanTimer > 0 || 'bioscan did not trigger' });

    // Medbay -> Main Spine (Aft) -> Main Spine (Forward)
    await walkRoute(
      'Walk: Medbay -> Main Spine (Aft) -> Main Spine (Forward)',
      [[8.6, 0], [13.0, 0], [15.5, 0], [17.0, 0]],
      { expectZone: 'spineFore' },
    );

    // Main Spine (Forward) -> Survey Lab (Assay Arch + Crystal Harmonic Synth!)
    await walkRoute(
      'Walk: Main Spine (Forward) -> Survey Lab',
      [[16.7, 0], [16.7, -2.3]],
      { expectZone: 'surveyLab' },
    );
    await interactWith('assayArch', {
      verify: () => (life.assayTimer > 0 && codex.milestones.has('assay')) || 'assay did not complete',
    });
    await walkRoute('Walk: Survey Lab -> Crystal Synth Console', [[18.2, -2.1]], { expectZone: 'surveyLab' });
    await interactWith('labSynth', {
      verify: () => (ui.synthModal && !ui.synthModal.hidden) || 'synth modal did not open',
    });
    if (synth) {
      // Spy on the real play path so the Overdrive chord-lock fanfare can be asserted.
      const played = [];
      let pristinePlay = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (name, opts) => { played.push(typeof name === 'string' ? name : String(name)); return orig.call(sound, name, opts); };
          pristinePlay = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        // Complete all calibration rounds (1-4) through the real synth pressPad state machine!
        for (let r = 0; r < CALIBRATION_ROUNDS.length; r++) {
          synth.round = r;
          synth.inputSeq = [];
          synth.mode = 'listening';
          for (const padIdx of CALIBRATION_ROUNDS[r]) synth.pressPad(padIdx);
        }
        synth.stop();
        ui.toggleSynth(false);
        simStep(0.05);
        record('Toy: Crystal Synth 4-round Choir Calibration locked', codex.synthCalibrated && codex.milestones.has('synth'), '100% locked');
        record(
          'Audio: Overdrive chord-lock fanfare fires on the final round',
          played.includes('overdrive'),
          played.includes('overdrive') ? '' : `played=[${played.join(', ')}]`,
        );
      } finally {
        if (pristinePlay) delete sound.play;
      }
    } else {
      record('Synth: section present', false, 'synth missing from speedrun context');
    }

    // Survey Lab -> Main Spine (Forward) -> Crew Quarters -> Cabins 1–4
    await walkRoute(
      'Walk: Survey Lab -> Main Spine (Forward) -> Crew Quarters',
      [[16.7, 0], [15.0, 0], [15.0, 1.9]],
      { expectZone: 'quarters', tol: 0.3 },
    );

    const cabins = [
      { id: 'cabin1', doorX: 13.68 },
      { id: 'cabin2', doorX: 15.57 },
      { id: 'cabin3', doorX: 17.48 },
      { id: 'cabin4', doorX: 19.38 },
    ];
    for (const c of cabins) {
      await walkRoute(
        `Walk: Quarters -> ${c.id}`,
        [[c.doorX, 1.9], [c.doorX, 3.6]],
        { expectZone: c.id, tol: 0.45 },
      );
      await interactWith(`log-${c.id}`, {
        verify: () => codex.logs.has(c.id) || `crew log ${c.id} not unlocked`,
      });
      await walkRoute(
        `Walk: ${c.id} -> Quarters`,
        [[c.doorX, 1.9]],
        { expectZone: 'quarters', tol: 0.45 },
      );
    }

    // Quarters -> Main Spine (Forward) -> Bridge
    await walkRoute(
      'Walk: Crew Quarters -> Main Spine (Forward) -> Bridge',
      [[15.0, 1.9], [15.0, 0], [19.4, 0], [21.1, 0]],
      { expectZone: 'bridge' },
    );
    await interactWith('commandChair', { verify: () => controls.mode === 'sit' || 'did not enter sit mode' });
    controls.standUp();
    simStep(0.05);
    record('Action: stood up from Command Chair', controls.mode === 'walk', `mode=${controls.mode}`);

    await walkRoute('Walk: Bridge -> Lighting Console', [[21.4, -1.6]], { expectZone: 'bridge' });
    const mood0 = starship.shipMood;
    await interactWith('bridgeMood', { verify: () => starship.shipMood !== mood0 || 'ship lighting did not cycle' });

    await walkRoute('Walk: Bridge -> Astrogation Table', [[22.4, -1.1], [23.4, -1.2]], { expectZone: 'bridge' });
    await interactWith('astrogation');

    // Bridge -> Main Spine (Fore & Aft) -> L-Shaped Stairwell DOWN to Deck 02!
    await walkRoute(
      'Walk: Bridge -> Main Spine -> Stairwell DOWN -> Deck 02 Landing',
      [
        [21.1, 0],
        [19.2, 0],
        [14.2, 0],
        [11.3, 0],
        [11.3, 1.8],
        [11.3, 4.45],
        [15.5, 4.45],
        [15.5, 2.2],
      ],
      { expectZone: 'stairLower', tol: 0.55 },
    );
    record(
      'Elevation: descended stairwell to Deck 02',
      Math.abs(controls.pos.y - (ORBIT.y + DECK.lower)) < 0.3,
      `y=${controls.pos.y.toFixed(2)}`,
    );

    // Deck 02: Stairwell Landing -> Lower Spine -> Hydroponics
    await walkRoute(
      'Walk: Deck 02 Landing -> Lower Spine -> Hydroponics',
      [[15.5, 0], [15.9, 0], [15.9, -2.2], [14.9, -2.6]],
      { expectZone: 'hydroponics' },
    );
    await interactWith('hydroMist', { expectCue: 'mist', verify: () => life.mistTimer > 0 || 'botanical mist did not trigger' });

    // Hydroponics -> Lower Spine -> Cargo Hold
    await walkRoute(
      'Walk: Hydroponics -> Lower Spine -> Cargo Hold',
      [[15.9, -2.0], [15.9, 0], [9.7, 0], [9.7, -2.2]],
      { expectZone: 'cargoHold' },
    );

    // Cargo Hold -> Lower Spine -> Life Support & EVA Bay
    await walkRoute(
      'Walk: Cargo Hold -> Lower Spine -> Life Support & EVA',
      [[9.7, 0], [8.6, 0], [8.6, 2.5]],
      { expectZone: 'evaBay' },
    );
    await interactWith('evaHatch');

    // Spacewalk: cycle the airlock, recalibrate all five hull sensor nodes, test the
    // hull collision and the tether, then come back in through the exterior hatch.
    await waitFadeClear();
    record('EVA: airlock cycled to a tethered spacewalk', controls.mode === 'eva' && controls.zone === 'eva', `mode=${controls.mode} zone=${controls.zone}`);
    record('EVA: ship interior hidden, exterior shown', starship.group.visible && !starship.interior.visible, `interior=${starship.interior.visible}`);
    const evaHold = (code, steps) => {
      controls.keys.add(code);
      for (let i = 0; i < steps; i++) simStep(0.033);
      controls.keys.delete(code);
    };
    // thrust: W away from the hatch must actually move the suit
    const evaZ0 = controls.pos.z;
    evaHold('KeyW', 60);
    record('EVA: thruster pack moves the suit', controls.pos.z > evaZ0 + 2, `drifted ${(controls.pos.z - evaZ0).toFixed(1)}m`);
    // Audio: the thruster-pack sound path must never throw, even before the
    // AudioContext is unlocked (headless runs never gesture).
    let audioSmoke = null;
    try {
      sound?.update?.({ zone: 'space', camera, evaThrust: 1 });
      audioSmoke = true;
    } catch (err) {
      audioSmoke = String(err?.message || err);
    }
    record('Audio: EVA thruster-pack update path', audioSmoke === true, audioSmoke === true ? '' : audioSmoke);
    // Audio: the suit-interior bed (used while aboard the spacewalk) must never throw either.
    let audioSuit = null;
    try {
      sound?.update?.({ zone: 'eva', camera, evaThrust: 0.75 });
      audioSuit = true;
    } catch (err) {
      audioSuit = String(err?.message || err);
    }
    record('Audio: EVA suit-interior update path', audioSuit === true, audioSuit === true ? '' : audioSuit);
    // Helmet lamp: L toggles it, and it tracks the camera every frame.
    const lampOn = eva.setLamp(true);
    simStep(0.016);
    const lampFollows = eva.lampGroup.visible && eva.lampGroup.position.distanceTo(camera.position) < 0.05;
    record('EVA: helmet lamp toggles and tracks the camera', lampOn === true && lampFollows,
      lampFollows ? '' : `lamp at ${eva.lampGroup.position.distanceTo(camera.position).toFixed(2)}m from camera`);
    eva.setLamp(false);
    // Touch parity: the LAMP button is the same toggle on touch devices — firing it
    // through the button's real pointer handler must flip the lamp like the L key.
    const lampBtnEl = document.getElementById('lampBtn');
    let touchLamp = null;
    try {
      eva.setLamp(false);
      lampBtnEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
      const onAfterFirst = eva.lampOn;
      lampBtnEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2 }));
      touchLamp = onAfterFirst === true && eva.lampOn === false;
    } catch (err) {
      touchLamp = String(err?.message || err);
    }
    record('EVA: touch LAMP button toggles the helmet lamp', touchLamp === true, touchLamp === true ? '' : touchLamp);
    eva.setLamp(false);
    // collision: turn around and ram the hull; the ray test must stop the suit outside it
    controls.vel.set(0, 0, 0);
    controls.yaw = 0;
    controls.pitch = 0;
    evaHold('KeyW', 400);
    const hullGap = controls.pos.z - (eva.hatchWorld.z - 0.2);
    record('EVA: hull collision stops the suit at the surface', hullGap > 0.3 && hullGap < 3, `gap=${hullGap.toFixed(2)}m`);
    for (const node of eva.nodes) {
      controls.pos.copy(node.world).addScaledVector(node.normal, 3);
      controls.vel.set(0, 0, 0);
      simStep(0.016);
      await interactWith(`hullNode:${node.id}`, { verify: () => codex.hullNodes.has(node.id) || 'node not recorded' });
    }
    record(
      'EVA: all 5 hull sensor nodes recalibrated',
      codex.hullNodes.size === eva.nodes.length && codex.milestones.has('hullSurvey'),
      `${codex.hullNodes.size}/${eva.nodes.length} nodes`,
    );
    // tether: thrust straight out until the line goes taut
    controls.pos.copy(eva.startPos);
    controls.vel.set(0, 0, 0);
    controls.yaw = Math.PI;
    controls.pitch = 0;
    evaHold('KeyW', 900);
    const tetherLen = controls.pos.distanceTo(eva.anchor);
    record('EVA: tether holds at its full length', tetherLen > 100 && tetherLen <= 120.5, `${tetherLen.toFixed(1)}m`);
    controls.pos.copy(eva.startPos);
    controls.vel.set(0, 0, 0);
    simStep(0.016);
    await interactWith('evaReturn');
    await waitFadeClear();
    record('EVA: re-entered the airlock into Life Support & EVA', controls.mode === 'walk' && controls.zone === 'evaBay', `mode=${controls.mode} zone=${controls.zone}`);

    // EVA Bay -> Lower Spine -> Hangar Bay -> Engineering (Drive Core)
    await walkRoute(
      'Walk: EVA Bay -> Lower Spine -> Hangar Bay',
      [[8.6, 0], [6.2, 0], [0, 0]],
      { expectZone: 'hangar' },
    );

    // Signal Bell — walk to the stand in the Hangar Bay and strike all five species.
    if (bell) {
      const bellWorld = bell.worldPos;
      const walkedBell = await walkRoute(
        'Walk: Hangar Bay -> Signal Bell',
        [[bellWorld.x - 0.4, bellWorld.z + 1.0]],
        { expectZone: 'hangar', tol: 0.7 },
      );
      if (walkedBell) {
        for (let k = 0; k < 5; k++) {
          await interactWith('signalBell', {
            expectCue: 'bell',
            verify: () => codex.resonance.size === Math.min(k + 1, 5) || `resonance is ${codex.resonance.size}/5 after strike ${k + 1}`,
          });
        }
        record(
          'Signal Bell: Carillon milestone unlocked at 5/5 species',
          codex.milestones.has('carillon'),
          `species=${codex.resonance.size} strikes=${codex.bellStrikes} milestones=${codex.milestones.size}`,
        );
        record(
          'Signal Bell: tracker dots lit & strikes recorded',
          bell.full && bell.strikes === 5 && codex.resonance.size === 5,
          `full=${bell.full} strikes=${bell.strikes}`,
        );
      }
    } else {
      record('Signal bell: section present', false, 'bell missing from speedrun context');
    }

    await walkRoute(
      'Walk: Hangar Bay -> Engineering (Drive Core)',
      [[-6.2, 0], [-8.0, 0]],
      { expectZone: 'engineering' },
    );
    const coreBefore = starship.coreMode;
    await interactWith('driveCoreConsole', {
      verify: () => (starship.coreMode !== coreBefore && codex.milestones.has('overdrive')) || 'core mode did not shift',
    });

    // Engineering -> Hangar -> Orbital Flight Deck (walk all the way out to cradle!)
    await walkRoute(
      'Walk: Engineering -> Hangar -> Orbital Flight Deck cradle',
      [[-6.2, 0], [-1.0, 0], [-1.0, 3.8], [-1.0, 14.0]],
      { expectZone: 'flightDeck' },
    );

    // Walk back UP the Stairwell (Deck 02 -> Deck 01 round trip!)
    await walkRoute(
      'Walk: Flight Deck -> Hangar -> Lower Spine -> Stairwell UP -> Main Spine',
      [
        [-1.0, 3.8],
        [-1.0, 0],
        [7.0, 0],
        [15.5, 0],
        [15.5, 2.2],
        [15.5, 4.45],
        [11.3, 4.45],
        [11.3, 1.8],
        [11.3, 0],
      ],
      { expectZone: 'spineAft', tol: 0.55 },
    );
    record(
      'Elevation: ascended stairwell back to Deck 01',
      Math.abs(controls.pos.y - ORBIT.y) < 0.3,
      `y=${controls.pos.y.toFixed(2)}`,
    );

    // Outside orbital view toggle
    toggleOutsideView();
    simStep(0.05);
    record('View: Outside orbital view entered', controls.mode === 'outside', `mode=${controls.mode}`);
    toggleOutsideView();
    simStep(0.05);
    record('View: Returned inside from Outside view', controls.mode === 'walk', `mode=${controls.mode}`);

    // Transit return trip: Shearwater Concourse -> Kestrel Pod Pad -> walk freely off pad into hallway!
    goTo('podPad');
    await waitFadeClear();
    await walkRoute(
      'Transit Return: Pod Pad -> walk across Pod -> Hallway',
      [[POD.cx + 2.6, POD.cz], [HALL.x0 - 0.5, hallZ], [HALL.x0 + 3.0, hallZ]],
      { expectZone: 'hallway' },
    );

    // =========================================================================
    // 3. SPACE FLIGHT, RELAY KSO-R4, ORBITAL GATE, & FLIGHT DECK DOCKING
    // =========================================================================
    goTo('fly');
    await waitFadeClear();
    record('Vehicle: entered Ibis-7 flight mode', controls.mode === 'fly', `mode=${controls.mode}`);

    // Lift off
    controls.jumpQueued = true;
    controls.keys.add('Space');
    for (let i = 0; i < 20; i++) simStep(0.05);
    controls.keys.delete('Space');
    record('Flight: Ibis-7 lifted off cleanly', !shuttle.landed && ship.group.position.y > 2, `y=${ship.group.position.y.toFixed(1)}`);
    record('Flight: boarding ramp & landing gear retracted', ship.deployed < 0.05 && !ship.gearGroup.visible, `deployed=${ship.deployed.toFixed(2)}`);

    const spotOn = shuttle.toggleSpotlight();
    record('Flight: Ibis-7 spotlight toggle', spotOn === true, 'ON');
    shuttle.toggleSpotlight();

    // Shuttle Pulse Boost (KeyR), Aileron Barrel Roll (KeyZ) & Flight Telemetry HUD
    controls.keys.add('KeyW');
    controls.keys.add('KeyR');
    for (let i = 0; i < 16; i++) simStep(0.05);
    const shuttleFuelUsed = shuttle.boostFuel < 0.9;
    const flightHudShown = Boolean(ui.flightGauge && !ui.flightGauge.hidden && /m\/s/.test(ui.flightSpeed?.textContent || ''));
    const plumesShown = Boolean(ship.exhaustPlumes?.some((p) => p.visible));
    controls.keys.delete('KeyR');
    controls.keys.delete('KeyW');
    record('Flight: Ibis-7 pulse boost burns fuel, flares plumes & shows flight HUD', shuttleFuelUsed && flightHudShown && plumesShown, `fuel=${shuttle.boostFuel.toFixed(2)} speed=${Math.round(shuttle.speed)}`);

    controls.keys.add('KeyZ');
    simStep(0.05);
    const rolled = shuttle.rollTimer > 0.3;
    controls.keys.delete('KeyZ');
    for (let i = 0; i < 14; i++) simStep(0.05);
    record('Flight: Ibis-7 aileron barrel roll executes cleanly', rolled && shuttle.rollTimer === 0, `rollCool=${shuttle.rollCool.toFixed(2)}`);

    // Orbital Crystalline Asteroid Harvesting with twin pulse cannons
    const crystalAst = space.crystalAsteroids?.[0];
    if (spaceMiner && crystalAst) {
      const oreItem = crystalAst.userData.ore.item;
      const beforeOre = pack.count(oreItem);
      ship.group.position.copy(crystalAst.position).add(new THREE.Vector3(-120, 0, 0));
      shuttle.yaw = 0;
      shuttle.pitch = 0;
      shuttle.roll = 0;
      shuttle.vel.set(0, 0, 0);
      simStep(0.02);
      const lockedCrystal = spaceMiner.target?.asteroid === crystalAst && ui.flightTarget && !ui.flightTarget.hidden;
      record('Belt: flight HUD locks onto crystalline asteroid', lockedCrystal, ui.flightTarget?.textContent || 'none');

      controls.keys.add('Digit1');
      for (let i = 0; i < 45 && !crystalAst.userData.cracked; i++) simStep(0.04);
      controls.keys.delete('Digit1');
      record(
        'Belt: twin pulse cannons crack crystalline asteroid & harvest ore into pack',
        Boolean(crystalAst.userData.cracked && !crystalAst.visible && pack.count(oreItem) > beforeOre),
        `${oreItem}: ${beforeOre} -> ${pack.count(oreItem)}`,
      );
    } else {
      record('Belt: crystalline asteroids & spaceMiner present', false, 'missing spaceMiner or crystalAsteroids');
    }

    // Fly through 3 Orbital Telemetry Gates (completes Chapter 3 gate objective!)
    for (let gi = 0; gi < 3; gi++) {
      const g = life.orbitalGates.gates[gi];
      ship.group.position.copy(g.pos);
      shuttle.vel.set(0, 20, 0);
      simStep(0.05);
    }
    record('Flight: 3 Orbital Telemetry Gates boost & log codex', codex.gates.size >= 3, `gates=${codex.gates.size}/6`);

    // Belt Echo Shards: fly within scoop range of all five holographic shards —
    // the side hunt the telemetry gates do not cover. Each recovery plays the
    // shard's species bell cue and is logged in the codex.
    if (echoShards) {
      const playedShards = [];
      let pristineShard = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (n, opts) => { playedShards.push(typeof n === 'string' ? n : String(n)); return orig.call(sound, n, opts); };
          pristineShard = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        const shardsBefore = codex.echoShards.size;
        for (const shard of echoShards.shards) {
          ship.group.position.copy(shard.pos);
          shuttle.vel.set(0, 0, 0);
          simStep(0.05);
        }
        record(
          'Belt: all 5 Echo Shards recovered',
          codex.echoShards.size === shardsBefore + 5 && echoShards.collectedCount === 5 && echoShards.nextOpen() === null,
          `shards=${codex.echoShards.size}/5`,
        );
        record(
          'Audio: shard fanfare fires once per shard via the real collect path',
          playedShards.filter((n) => n === 'shard').length === 5,
          `shard=${playedShards.filter((n) => n === 'shard').length}`,
        );
        record(
          'Belt: Echo Hunter milestone unlocked at 5/5',
          codex.milestones.has('echo'),
          `milestones=${codex.milestones.size}`,
        );
      } finally {
        if (pristineShard) delete sound.play;
      }
    } else {
      record('Echo shards: section present', false, 'echoShards missing from speedrun context');
    }

    // Shooting star: the cosmic sky fires a meteor through the same timer/fire
    // path the live loop takes, and the comet wake must play through the real
    // sound dispatch path.
    if (life?.cosmicSky) {
      const playedComets = [];
      let pristineComet = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (n, opts) => { playedComets.push(typeof n === 'string' ? n : String(n)); return orig.call(sound, n, opts); };
          pristineComet = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        life.cosmicSky.triggerMeteor();
        const fired = playedComets.filter((n) => n === 'comet').length;
        record('Audio: comet wake fires when a shooting star crosses the sky', fired === 1, `comet=${fired}`);
      } finally {
        if (pristineComet) delete sound.play;
      }
    } else {
      record('Cosmic sky: etch section present', false, 'life.cosmicSky missing from speedrun context');
    }

    // Starcatch: the reticle on a live comet head offers the catch, and the
    // catch must record the codex catch, etch the sky and fire the catch cue
    // through the real key handler. Catches 1–3 also earn the Skywatcher.
    if (life?.cosmicSky) {
      const playedCatches = [];
      let pristineCatch = false;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (n, opts) => { playedCatches.push(typeof n === 'string' ? n : String(n)); return orig.call(sound, n, opts); };
          pristineCatch = true;
        }
      } catch { /* leave the pristine path alone */ }
      try {
        const etchesBefore = life.cosmicSky.etchCount();
        for (let k = 0; k < 3; k++) {
          life.cosmicSky.triggerMeteor();
          const head = life.cosmicSky.meteorHead(new THREE.Vector3());
          const { yaw, pitch } = yawPitchTo(camera.position, head);
          camera.rotation.order = 'YXZ';
          camera.rotation.set(pitch, yaw, 0);
          camera.updateMatrixWorld(true);
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', bubbles: true, cancelable: true }));
          window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyG', bubbles: true, cancelable: true }));
          simStep(0.02);
          await nextFrame();
        }
        const catchesFired = playedCatches.filter((n) => n === 'starCatch').length;
        record(
          'Starcatch: 3 comets caught via the real key handler',
          codex.starCatches.size === 3 && life.cosmicSky.etchCount() === etchesBefore + 3,
          `catches=${codex.starCatches.size} etches=${life.cosmicSky.etchCount() - etchesBefore}`,
        );
        record(
          'Audio: starcatch fanfare fires once per catch',
          catchesFired === 3,
          `starCatch=${catchesFired}`,
        );
        record(
          'Starcatch: Skywatcher milestone unlocked at 3/3',
          codex.milestones.has('skywatch'),
          `milestones=${codex.milestones.size}`,
        );
      } finally {
        if (pristineCatch) delete sound.play;
      }
    } else {
      record('Cosmic sky: section present', false, 'life.cosmicSky missing from speedrun context');
    }

    // Approach & scan Derelict Relay KSO-R4
    const relayPos = space.relay.position.clone();
    ship.group.position.set(relayPos.x - 45, relayPos.y, relayPos.z);
    shuttle.vel.set(0, 0, 0);
    shuttle.yaw = 0;
    shuttle.pitch = 0;
    ship.group.updateMatrixWorld(true);
    shuttle.cam.reset();
    simStep(0.05);
    triggerRadarPulse();
    const pulseHint = ui.hint?.textContent || '';
    record('Space: orbital pulse reports Relay KSO-R4 range & altitude', /RELAY KSO-R4 \d+ m, (level|\d+ m (above|below))/.test(pulseHint), pulseHint.slice(0, 70));
    record('Space: spherical Serath backdrop active & flat ground hidden', !outside.group.visible && Boolean(ctx.orbitBackdrop?.visible), `y=${ship.group.position.y.toFixed(0)}`);

    // World: the derelict relay blinks — the lamp breathes and the beacon ring
    // pulses. A frozen SOS would read as a crash, not a derelict, so the
    // guard requires the live opacity/scale to actually range. The window is
    // a full blink period (~2.62 s, not a single step): a net change over a
    // short window cancels out at any phase of the sine (peak or trough),
    // which is exactly what a frozen lamp would also show — so judge the
    // range across the whole period instead, which ranges by a wide margin
    // at every phase.
    try {
      const relay = space?.relay;
      if (!relay) {
        record('World: derelict relay lamp blinks and beacon ring pulses', false, 'relay missing');
      } else {
        const lamp = relay.userData.lampMat;
        const ring = relay.userData.beaconRing;
        let opMin = Infinity, opMax = -Infinity, sMin = Infinity, sMax = -Infinity;
        for (let i = 0; i < 60; i++) {
          simStep(0.05);
          const o = lamp ? lamp.opacity : 0;
          const s = ring ? ring.scale.x : 1;
          if (o < opMin) opMin = o;
          if (o > opMax) opMax = o;
          if (s < sMin) sMin = s;
          if (s > sMax) sMax = s;
        }
        await nextFrame();
        const opSpan = opMax - opMin;
        const ringSpan = sMax - sMin;
        record(
          'World: derelict relay lamp blinks and beacon ring pulses',
          Boolean(lamp && ring) && opSpan > 2e-3 && ringSpan > 2e-3,
          `opSpan=${opSpan.toFixed(3)} ringSpan=${ringSpan.toFixed(3)}`,
        );
      }
    } catch (err) {
      record('World: derelict relay lamp blinks and beacon ring pulses', false, String(err?.message || err));
    }

    // Audio: deep orbit engages the orbital ambience bed (a low breathing
    // star-drone) through the real update() path, and it fades cleanly back
    // out on the surface. The ping itself is sparse and time-based, so the
    // test asserts the bed's state contract rather than the ping schedule.
    try {
      await ensureAudioRunning();
      sound?.update?.({ zone: 'space', camera, spaceMix: 1 });
      const after = sound?.orbitHum;
      record(
        'Audio: orbital ambience engages in deep orbit',
        Boolean(after && after.gain > 0 && after.gain <= 0.34),
        after ? `gain=${after.gain.toFixed(3)}` : 'orbital bed stayed silent',
      );
      sound?.update?.({ zone: 'outdoors', camera, spaceMix: 0 });
      record(
        'Audio: orbital ambience fades on the surface',
        !sound?.orbitHum,
        sound?.orbitHum ? 'orbital bed stayed engaged' : 'faded out',
      );
    } catch (err) {
      record('Audio: orbital ambience never throws', false, String(err?.message || err));
    }
    await interactWith('derelictRelay', {
      verify: () => (codex.logs.has('relay') && codex.milestones.has('relay')) || 'relay telemetry not decoded',
    });

    // Fly to Vespera Shard orbital moonlet & sync its harmonic monolith
    if (space.vespera) {
      const vp = space.vespera.beaconPos.clone();
      ship.group.position.set(vp.x + 85, vp.y + 12, vp.z + 55);
      shuttle.vel.set(0, 0, 0);
      shuttle.cam.reset();
      ship.group.updateMatrixWorld(true);
      simStep(0.05);
      await interactWith('vesperaBeacon', {
        verify: () => (space.vespera.synced && codex.logs.has('vespera') && codex.milestones.has('vespera')) || 'Vespera Shard monolith did not sync',
      });
    }

    // Fly to Cryo-Comet Halcyon & scan its volatile ice core
    if (space.halcyon) {
      const hp = space.halcyon.corePos.clone();
      ship.group.position.set(hp.x - 85, hp.y + 14, hp.z + 55);
      shuttle.vel.set(0, 0, 0);
      shuttle.cam.reset();
      ship.group.updateMatrixWorld(true);
      simStep(0.05);
      await interactWith('halcyonCore', {
        verify: () => (space.halcyon.synced && codex.logs.has('halcyon') && codex.milestones.has('halcyon')) || 'Cryo-Comet Halcyon did not scan',
      });
    }

    // Approach Shearwater Flight Deck corridor & run docking autopilot
    ship.group.position.copy(starship.docking.corridorCenter);
    shuttle.vel.set(0, 0, 0);
    shuttle.yaw = Math.PI;
    ship.group.updateMatrixWorld(true);
    simStep(0.05);
    record('Docking: in Shearwater dock corridor', shuttle.inDockCorridor(), `dist=${ship.group.position.distanceTo(starship.docking.corridorCenter).toFixed(1)}m`);
    // Audio: the docking-autopilot engage cue must fire through the real
    // startDock → onDockEvent → sound.play path when the context runs.
    let dockCue = null;
    try {
      await ensureAudioRunning();
      const played = [];
      let pristine = false;
      try {
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (n, o) => { played.push(n); return orig.call(sound, n, o); };
          pristine = true;
        }
        shuttle.startDock();
      } finally {
        if (pristine) delete sound.play;
      }
      dockCue = played.includes('dock') ? 'synthesized' : `cue missing: ${played.join(', ') || 'none'}`;
    } catch (err) {
      dockCue = String(err?.message || err);
    }
    record('Audio: docking autopilot cue path', dockCue === 'synthesized', dockCue === 'synthesized' ? 'synthesized' : dockCue);
    for (let i = 0; i < 120 && !shuttle.docked; i++) {
      simStep(0.05);
      if (!fast && i % 2 === 0) await nextFrame();
    }
    await nextFrame();
    record('Docking: autopilot docked aboard Flight Deck', shuttle.docked && codex.milestones.has('dock'), `docked=${shuttle.docked}`);

    // Disembark docked shuttle and walk onto Flight Deck & into Hangar!
    for (let i = 0; i < 20; i++) simStep(0.05);
    record('Docking: boarding ramp & gear deployed on Flight Deck', ship.deployed > 0.95 && ship.gearGroup.visible, `deployed=${ship.deployed.toFixed(2)}`);
    leaveVehicle();
    simStep(0.05);
    record('Docking: disembarked inside docked Ibis-7', controls.mode === 'walk' && controls.pos.y > 2990, `zone=${controls.zone}`);
    // Shuttle docked at (-1, 2996.8, 14) with yaw=PI -> starboard (+local z) points toward -world z (toward Hangar!)
    // Local hatch x=1.3 -> world x = -1 - 1.3 = -2.3; local ramp z=2.8..6.9 -> world z = 14 - 2.8..14 - 6.9 = 11.2..7.1
    await walkRoute(
      'Walk: Docked Ibis-7 Cabin -> Ramp -> Flight Deck -> Hangar',
      [
        [-2.3, 14.0],
        [-2.3, 11.4],
        [-2.3, 6.8],
        [-1.0, 3.8],
        [-1.0, 1.5],
      ],
      { expectZone: 'hangar', tol: 0.7 },
    );

    // Cross-realm regression check: with shuttle DOCKED in orbit, surface at (-1, 14) must stay unobstructed!
    goTo('bay');
    await waitFadeClear();
    controls.teleport(new THREE.Vector3(-1, -2.75, 11), Math.PI, 0);
    simStep(0.05);
    await walkRoute(
      'Regression: surface apron unobstructed beneath docked shuttle',
      [[-1, 17]],
      { expectZone: 'outdoors' },
    );

    // =========================================================================
    // 4. GRAND FINALE: OPERATION HARMONIC DAWN + UI MODALS CHECK
    // =========================================================================
    if (missions) {
      const preState = missions.checkProgress();
      const ch4 = preState.chapters.find((c) => c.id === 'ch4');
      const evaTask = ch4?.tasks.find((t) => t.id === 't_eva');
      record(
        'Campaign: Chapter 4 credits the earlier spacewalk after docking',
        Boolean(evaTask?.done),
        evaTask ? `${ch4.doneCount}/${ch4.totalCount} tasks · ${evaTask.label}` : 'chapter missing',
      );
      // Campaign: the Frontier Survey chapter is the pre-finale objective —
      // the surveyor logs five of the frontier landmark milestones,
      // so the task must be satisfied before the finale is ready.
      const ch6 = preState.chapters.find((c) => c.id === 'ch6');
      const surveyTask = ch6?.tasks.find((t) => t.id === 't_survey');
      record(
        'Campaign: Chapter 6 Frontier Survey objective satisfied',
        Boolean(surveyTask?.done),
        surveyTask ? `${ch6.doneCount}/${ch6.totalCount} tasks · ${surveyTask.label} (${surveyTask.progress})` : 'chapter missing',
      );
      record(
        'Campaign: Chapters 1–6 complete & Finale unlocked',
        preState.finaleReady,
        `${preState.completedCount}/${preState.totalChapters} chapters · finaleReady=${preState.finaleReady}`,
      );
      goTo('bridge');
      await waitFadeClear();
      await walkRoute('Walk: Bridge -> Astrogation Finale Ignition', [[20.9, -1.3], [23.4, -1.2]], { expectZone: 'bridge' });
      await interactWith('astrogation', {
        label: 'Finale: Initiate Operation Harmonic Dawn',
        verify: () => (finale?.active && codex.finaleCompleted) || 'finale did not ignite',
      });
      const early = !ui.finaleModal.hidden;
      let outside = false;
      for (let i = 0; i < 400 && ui.finaleModal.hidden; i++) { simStep(0.05); outside ||= controls.mode === 'outside'; }
      record(
        'Finale: the sky first, from outside the ship, then the summary',
        !early && outside && !ui.finaleModal.hidden && controls.mode === 'walk' && controls.zone === 'bridge',
        `${early ? 'summary came up at once' : 'summary waited'} · ${outside ? 'seen from outside' : 'never went outside'} · ${ui.finaleModal.hidden ? 'and never came' : 'then opened'} · ${controls.mode} in ${controls.zone}`,
      );
      const postState = missions.evaluate();
      record(
        'Campaign: 7/7 Chapters Complete & Aurora Active',
        postState.allDone && finale?.active,
        `rank=${postState.rank.tier} (${postState.rank.title})`,
      );

      // Audio: the Harmonic Dawn finale must reshape the generative ambient pad
      // to the Serath harmonic chord set (through the real sound.update path).
      try {
        await ensureAudioRunning();
        sound?.update?.({ zone: 'space', camera, spaceMix: 0.85, aboard: true, evaThrust: 0, crystal: null });
        const chord = sound?.finalePad;
        const tones = new Set([175, 262, 349, 412, 528, 659, 784]);
        record(
          'Audio: Harmonic Dawn reshapes the ambient pad',
          sound?.finaleActive === true && Array.isArray(chord) && chord.length === 4 && chord.every((hz) => tones.has(hz)) && chord[0] === 175,
          Array.isArray(chord) ? `chord=[${chord.join(', ')}]` : 'pad reshape did not fire',
        );
      } catch (err) {
        record('Audio: Harmonic Dawn reshapes the ambient pad', false, String(err?.message || err));
      }
      ui.toggleFinale(false);
      simStep(0.05);

      // Watching it again, and going back in before it is over.
      triggerHarmonicDawn({ showModal: false });
      for (let i = 0; i < 60 && (controls.mode !== 'outside' || isFading()); i++) simStep(0.05);
      const leave = actionFor()?.label;
      actionFor()?.run();
      for (let i = 0; i < 40; i++) simStep(0.05);
      record('Finale: INSIDE leaves it early', leave === 'INSIDE' && controls.mode === 'walk' && !document.body.classList.contains('cinema') && ui.finaleModal.hidden, `prompt=${leave} · mode=${controls.mode}`);
    } else {
      record('Missions: section present', false, 'missions missing from speedrun context');
    }

    // Verify all 4 Codex tabs render cleanly without errors
    ui.toggleCodex(true);
    const tabMarkers = {
      missions: 'Operation Harmonic Dawn',
      zones: 'Pin Compass Waypoint',
      archive: 'Crew Logs',
      toys: 'Playable World Toys',
    };
    const tabMissing = [];
    for (const [tab, marker] of Object.entries(tabMarkers)) {
      ui.setCodexTab(tab);
      await nextFrame();
      if (!ui.codexBody.innerHTML.includes(marker)) tabMissing.push(`${tab}: missing "${marker}"`);
    }
    record('UI: all 4 Codex tabs render cleanly', tabMissing.length === 0, tabMissing.length ? tabMissing.join('; ') : 'missions/zones/archive/toys');
    ui.toggleCodex(false);

    // Verify Mission Help modal also renders post-completion state cleanly
    ui.toggleHelp(true);
    await nextFrame();
    record('UI: Mission Help post-campaign state renders cleanly', !ui.helpModal.hidden && ui.helpBody.innerHTML.includes('All 7 Campaign Chapters Finished'), 'post-campaign hints');
    ui.toggleHelp(false);

    // The crew are up, and waiting in the bay.
    goTo('bay');
    await waitFadeClear();
    record('Crew: up and about once the campaign is over', crew.up && vault.awake && crew.strangers.length === crew.members.length, `up=${crew.up} · ${crew.strangers.length} to meet`);
    for (const { who, figure } of crew.members) {
      const { x, z } = figure.position, d = Math.hypot(x, z);
      await walkRoute(`Walk: Bay -> ${who.name}`, [[0, 0], [x - (x / d) * 1.8, z - (z / d) * 1.8]], { expectZone: 'bay' });
      await interactWith(`crew-${who.id}`, { verify: () => comms.line?.who === who.name || `${comms.line?.who ?? 'nobody'} is talking` });
    }
    record('Crew: everyone met', codex.crewMet && !crew.strangers.length, `${crew.strangers.length} left to meet`);

    // Verify zero HUD overlap outdoors (with Compass active!)
    goTo('camp');
    await waitFadeClear();
    simStep(0.2);
    const outdoorClashes = hudOverlapCheck();
    record('UI: zero HUD overlaps outdoors with Compass', outdoorClashes.length === 0, outdoorClashes.length ? outdoorClashes.join(', ') : 'clean layout');

    // Photo Mode: Enter captures the current view as a PNG (downloaded on real
    // devices, returned as a data URL so the run can verify the pipeline).
    if (typeof capturePhoto === 'function' && getPhotoCount) {
      ui.togglePhotoMode(true);
      await nextFrame();
      const photosBefore = getPhotoCount();
      // Spy on the real capturePhoto path and assert the shutter cue fires.
      const played = [];
      let pristine = false;
      let captured = null;
      try {
        await ensureAudioRunning();
        if (sound && typeof sound.play === 'function') {
          const orig = sound.play;
          sound.play = (n, o) => { played.push(n); return orig.call(sound, n, o); };
          pristine = true;
        }
        captured = capturePhoto({ download: false });
      } finally {
        if (pristine) delete sound.play;
      }
      const photosAfter = getPhotoCount();
      ui.togglePhotoMode(false);
      await nextFrame();
      record(
        'Photo Mode: Enter captures a PNG snapshot of the current view',
        typeof captured === 'string' && captured.startsWith('data:image/png') && captured.length > 200 && photosAfter === photosBefore + 1 && ui.photoMode === false,
        `photos=${photosBefore}->${photosAfter}`,
      );
      record(
        'Audio: photo shutter cue fires via the real capturePhoto path',
        played.includes('shutter'),
        played.includes('shutter') ? '' : `played=[${played.join(', ')}]`,
      );
    } else {
      record('Photo: capture path present', false, 'capturePhoto/getPhotoCount missing from speedrun context');
    }

    // =========================================================================
    // 4a. THE FIELD KIT: lockers, mining, workbench, blaster and grappling hook
    // =========================================================================
    if (gear) {
      goTo('camp');
      await waitFadeClear();
      controls.frozen = false;
      const stand = (x, z) => { controls.teleport(new THREE.Vector3(x, controls.floorAt(x, z, { near: 1 }) ?? 0, z), 0, 0); simStep(0.02); };
      const aim = (x, y, z) => { const a = yawPitchTo(camera.position, new THREE.Vector3(x, y, z)); controls.yaw = a.yaw; controls.pitch = a.pitch; };
      const fire = (secs, each = null) => {
        controls.triggerTouch = true;
        for (let i = 0; i < secs * 30; i++) { each?.(); simStep(1 / 30); }
        controls.triggerTouch = false;
      };
      stand(gear.caches[0].x + 6, gear.caches[0].z);
      controls.jump();
      controls.touchClimb = true;
      for (let i = 0; i < 40; i++) simStep(0.03);
      controls.touchClimb = false;
      record('Field kit: no jetpack before its locker is found', !controls.jetFlight && !pack.has('jetpack'), `flight=${controls.jetFlight}`);

      for (const c of gear.caches) {
        stand(c.x + 2.2, c.z + 1.2);
        await interactWith(`cache-${c.id}`, {
          label: `Interact: ${c.gear ? `${c.gear} locker` : `salvage ${c.id}`}`, expectCue: 'cacheOpen',
          verify: () => (codex.caches.has(c.id) && (!c.gear || pack.has(c.gear))) || 'nothing recovered',
        });
      }
      record('Field kit: all four finds complete the outfit', codex.gear.size === 4 && codex.milestones.has('outfitted'), [...codex.gear].join(', '));

      // Hold thrust up the airlock ramp, coast over the lintel and land on
      // the roof. The open doorway underneath must not swallow the player.
      controls.teleport(new THREE.Vector3(airX, -1.15, -15), Math.PI);
      simStep(0.05);
      controls.jump();
      controls.keys.add('Space');
      for (let i = 0; i < 14; i++) simStep(0.05);
      controls.keys.add('KeyW');
      for (let i = 0; i < 8; i++) simStep(0.05);
      controls.keys.delete('KeyW');
      for (let i = 0; i < 4; i++) simStep(0.05);
      controls.keys.clear();
      for (let i = 0; i < 60 && !controls.grounded; i++) simStep(0.05);
      record('Jetpack: lands above the airlock and stays outside', controls.grounded && controls.jetAllowed
        && controls.zone === 'outdoors' && controls.pos.y >= ROOM.H && controls.pos.z > AIRLOCK.zOut - 0.75,
        controls.pos.toArray().join(', '));

      if (gear.tool !== 'multitool') gear.select('multitool');
      const vein = deposits.list.find((d) => d.item === 'quartz');
      stand(vein.x + 6, vein.z + 3);
      aim(vein.x, vein.y + vein.lift, vein.z);
      const had = pack.count('quartz');
      fire(3);
      const mined = pack.count('quartz') - had;
      const aimEl = document.getElementById('gearAim');
      const aimVisible = Boolean(aimEl && !aimEl.hidden);
      const aimText = aimEl?.textContent || '';
      record('Mining beam: a crystal breaks into quartz', mined >= 20 && vein.left === vein.full - mined && vein.size < 1 && codex.milestones.has('prospector'), `+${mined} quartz · heat ${gear.heat.toFixed(2)}`);
      let jammed = false, sweetSeen = false;
      fire(5, () => {
        if (gear.heat >= 0.55 && !gear.jammed) sweetSeen ||= document.getElementById('toolHeat')?.classList.contains('sweet');
        jammed ||= gear.jammed;
      });
      for (let i = 0; i < 90; i++) simStep(1 / 30);
      record('Mining beam: overheats, then cools', jammed && !gear.jammed && sweetSeen && aimVisible && aimText.includes('Quartz'), `jammed=${jammed} · sweet=${sweetSeen} · aim=${aimVisible ? aimText : 'hidden'}`);

      ui.togglePack(true);
      const slots = pack.capacity;
      const kitTab = (id) => document.querySelector(`#packBody [data-pack-tab="${id}"]`)?.click();
      kitTab('bench');
      document.querySelector('#packBody [data-build="frame"]')?.click();
      kitTab('cargo');
      record('Workbench: builds a pack frame from the pack window', pack.built('frame') && pack.capacity > slots && document.querySelectorAll('#packBody .pack-grid li').length === pack.capacity, `${slots} to ${pack.capacity} slots`);
      kitTab('armory');
      const fit = (id) => {
        document.querySelector(`#packBody [data-frame-id="${id}"]`)?.click();
        document.querySelector(`#packBody [data-equip="${id}"]`)?.click();
        return codex.armory.equipped === id && gear.tool === 'blaster';
      };
      record('Armory: compare and equip scattergun, then return to carbine', fit('finch') && fit('rook'), codex.armory.equipped);
      ui.togglePack(false);
      controls.frozen = false;

      if (gear.tool !== 'blaster') gear.select('blaster');
      const site = wardens.sites[0], home = site.home;
      stand(home.x + 13, home.z + 8);
      const cores = pack.count('core');
      wardens.provoke(site.id);
      const foes = wardens.members.filter((w) => w.site === site);
      // The warden circles on the fight clock, so aim at the nearest live
      // one every step rather than a stale position. The aim HUD refreshes on a
      // 0.1 s cadence, so forcing its recompute on the closing frame makes the
      // capture deterministic rather than a race inside that cadence.
      let wardenAimVisible = false, wardenAimText = '';
      for (let i = 0; i < 20; i++) {
        const live = foes.filter((o) => !o.dead).sort((a, b) => a.pos.distanceTo(controls.pos) - b.pos.distanceTo(controls.pos))[0];
        if (live) aim(live.pos.x, live.pos.y, live.pos.z);
        gear._aimT = 0;
        simStep(1 / 30);
        const el = document.getElementById('gearAim');
        wardenAimVisible = Boolean(el && !el.hidden);
        wardenAimText = el?.textContent || '';
        if (wardenAimVisible && /WARDEN|CHARGING/.test(wardenAimText)) break;
      }
      let spent = 0;
      for (; spent < 60 && !site.cleared; spent++) fire(0.5, () => { const w = foes.find((o) => !o.dead); if (w) aim(w.pos.x, w.pos.y, w.pos.z); controls.triggerTouch = !gear.jammed; });
      const lampColor = new THREE.Color();
      gear.vaultLamps.getColorAt(0, lampColor);
      const lampCleared = lampColor.getHex() === 0x7fffe0;
      record('Blaster: clears a Warden vault for its cores', site.cleared && pack.count('core') === cores + 3 && codex.milestones.has('vaultbreaker') && wardenAimVisible && /WARDEN|CHARGING/.test(wardenAimText) && lampCleared, `${(spent * 0.5).toFixed(0)}s · shield ${Math.round(gear.shield)} · aim=${wardenAimVisible ? wardenAimText : 'hidden'} · lamp=#${lampColor.getHexString()}`);

      gear.select('grapple');
      const wall = outside.blockers.filter((b) => b.mesa && Math.hypot(b.x, b.z) < 260)
        .map((b) => ({ ...b, rise: (outside.mesaTop(b.x, b.z) ?? 0) - controls.floorAt(b.x + b.r + 12, b.z, { near: 1 }) }))
        .filter((b) => b.rise > 8 && b.rise < 24).sort((a, b) => a.r - b.r)[0];
      let rim = wall.x + wall.r + 4;
      while ((outside.mesaTop(rim, wall.z) ?? -99) < outside.mesaTop(wall.x, wall.z) - 5) rim -= 0.4;
      stand(wall.x + wall.r + 10, wall.z);
      aim(rim, outside.mesaTop(wall.x, wall.z) - 3, wall.z);
      for (let i = 0; i < 10; i++) simStep(1 / 30);
      fire(5);
      for (let i = 0; i < 200 && !controls.grounded; i++) simStep(1 / 30);
      record('Grappling hook: reels up a mesa', codex.milestones.has('skyhook') && controls.grounded && controls.tether === null, `rise ${wall.rise.toFixed(0)}m · y=${controls.pos.y.toFixed(1)}`);
      gear.select(null);
    } else {
      record('Field kit present in the speedrun context', false, 'gear missing');
    }

    // =========================================================================
    // 4b. THE LIVING PLAINS: songs, the Leviathan, jetpack and survey map
    // =========================================================================
    if (fauna && leviathan) {
      goTo('camp');
      await waitFadeClear();
      controls.frozen = false;
      const groundAt = (x, z) => new THREE.Vector3(x, controls.floorAt(x, z, { near: 1 }) ?? 0, z);
      const singers = {
        strider: () => [fauna.herd.members[0].pos, 23],
        skyray: () => [fauna.flock.members[0].pos, 17],
        glimmer: () => [{ x: fauna.warren.home.x, z: fauna.warren.home.y }, 4.2],
      };
      for (const id of ['strider', 'skyray', 'glimmer']) {
        // They roam: go round them to a side where nothing nearer is in the view.
        const singer = interactables.items.find((it) => it.id === `song-${id}`);
        for (let i = 0; i < 8 && (i === 0 || interactables.active !== singer); i++) {
          const [at, away] = singers[id](), a = i * 0.8 + 0.66;
          controls.teleport(groundAt(at.x + Math.cos(a) * away, at.z + Math.sin(a) * away), 0, 0);
          simStep(0.02);
          Object.assign(controls, yawPitchTo(camera.position, getItemPos(singer, new THREE.Vector3())));
          simStep(0.016);
        }
        const before = codex.songs.size;
        await interactWith(`song-${id}`, {
          label: `Interact: ${id} song`, expectCue: `${id}Call`,
          verify: () => (codex.songs.has(id) && codex.songs.size === before + 1) || 'song not recorded',
        });
      }
      record('Songs: three parts complete the songbook', codex.milestones.has('songbook') && codex.pinnedWaypoint === 'lm:spire', `pinned=${codex.pinnedWaypoint}`);

      const spire = outside.landmarks.find((l) => l.key === 'spire').obj;
      controls.teleport(groundAt(spire.x + 6, spire.z + 4), 0, 0);
      simStep(0.02);
      await interactWith('choirSpire', { label: 'Interact: sing to the Leviathan', verify: () => leviathan.near || 'she did not hear' });
      let ticks = 0;
      for (; ticks < 1600 && (leviathan.state !== 'circle' || leviathan.seat.distanceTo(controls.pos) > 100); ticks++) simStep(0.05);
      record('Leviathan: arrives with the dusk', leviathan.state === 'circle' && getSun() < 0.1, `${(ticks * 0.05).toFixed(0)}s · sun=${getSun().toFixed(2)}`);
      await interactWith('leviathan', { label: 'Interact: ride the Leviathan', verify: () => (controls.mode === 'ride' && codex.milestones.has('leviathan')) || `mode=${controls.mode}` });

      controls.keys.add('Space');
      const low = leviathan.pos.y, from = leviathan.pos.clone();
      for (let i = 0; i < 160; i++) simStep(0.05);
      controls.keys.delete('Space');
      record('Leviathan: climbs and carries the rider', leviathan.pos.y > low + 30 && controls.pos.distanceTo(leviathan.seat) < 3, `+${(leviathan.pos.y - low).toFixed(0)}m, ${from.distanceTo(leviathan.pos).toFixed(0)}m flown`);
      for (let i = 0; i < 400 && controls.mode === 'ride'; i++) { leapOff(); simStep(0.05); }
      const leapt = controls.mode === 'walk' && !controls.grounded;
      for (let i = 0; i < 1600 && !controls.grounded; i++) simStep(0.05);
      record('Leviathan: leap off and land', leapt && controls.grounded, `y=${controls.pos.y.toFixed(1)}`);

      // Jump beside a mesa, hold the jetpack and set down on its summit.
      const mesa = outside.blockers.filter((b) => b.mesa && Math.hypot(b.x, b.z) < 260)
        .map((b) => ({ ...b, rise: (outside.mesaTop(b.x, b.z) ?? 0) - controls.floorAt(b.x + b.r + 12, b.z, { near: 1 }) }))
        .filter((b) => b.rise > 8 && b.rise < 24).sort((a, b) => a.r - b.r)[0];
      controls.teleport(groundAt(mesa.x + mesa.r + 8, mesa.z), Math.PI / 2, 0);
      simStep(0.02);
      controls.jump();
      controls.keys.add('Space');
      let top = -Infinity;
      for (let i = 0; i < 1200; i++) {
        const over = Math.abs(controls.pos.x - mesa.x) < 3, clear = controls.pos.y > outside.mesaTop(mesa.x, mesa.z) + 3;
        if (clear && controls.pos.x > mesa.x + 3) controls.keys.add('KeyW'); else controls.keys.delete('KeyW');
        if (over) controls.keys.delete('Space');
        simStep(0.03);
        top = Math.max(top, controls.pos.y);
        if (i > 5 && controls.grounded) break;
      }
      controls.keys.clear();
      simStep(0.03);
      record('Jetpack: lands on a mesa summit', controls.grounded && codex.milestones.has('summit'), `rise ${mesa.rise.toFixed(0)}m · peak ${top.toFixed(0)}m · y=${controls.pos.y.toFixed(1)}`);
      controls.keys.add('KeyW');
      for (let i = 0; i < 1500 && !(controls.grounded && controls.pos.y < outside.mesaTop(mesa.x, mesa.z) - 5); i++) simStep(0.03);
      controls.keys.clear();
      record('Jetpack: walks off the summit and lands below', controls.grounded && controls.pos.y < outside.mesaTop(mesa.x, mesa.z) - 5, `y=${controls.pos.y.toFixed(1)}`);

      ui.toggleMap(true);
      await nextFrame();
      const px = document.getElementById('mapCanvas').getContext('2d').getImageData(0, 0, 720, 720).data;
      const shades = new Set();
      for (let i = 0; i < px.length; i += 4 * 997) shades.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
      const songRows = document.querySelectorAll('#mapSongs li.done').length;
      record('Survey map: draws the frontier and the song', shades.size > 40 && songRows === 3 && ui.hasOpenModal(), `${shades.size} shades · ${songRows}/3 songs`);
      ui.toggleMap(false);
      controls.frozen = false;

      const cap = biomes.obstacles.find((o) => o.roost === 0);
      const x = cap.x + cap.r * 0.6, z = cap.z;
      controls.teleport(groundAt(x, z), 0);
      simStep(0.05);
      controls.jetFuel = 1;
      controls.jump();
      controls.keys.add('Space');
      for (let i = 0; i < 40; i++) simStep(0.05);
      controls.keys.clear();
      const lid = cap.span(x, z, 0.35);
      record('Jetpack: gills stop a sustained ascent', Math.abs(controls.pos.y + 1.8 - lid.y0) < 0.01
        && controls.canStandAt(x, controls.pos.y, z), controls.pos.toArray().join(', '));
      for (const p of biomes.nursery) {
        controls.teleport(new THREE.Vector3(p.x, p.y + 4, p.z), 0);
        for (let i = 0; i < 25; i++) simStep(0.05);
      }
      record('Warm wings: all three landings recover the recorder', controls.grounded && codex.roosts.size === 3
        && codex.logs.has('canopy') && !biomes.markers.visible, [...codex.roosts].join(', '));
      // A short landmark can sit under a cap, but its old full-height
      // blocker would trap a walker even after a successful landing.
      const caps = biomes.obstacles.filter((o) => o.fungal === 'cap');
      const landmarks = controls.obstacles.filter((o) => o.low);
      const obstructed = caps.filter((o) => landmarks.some((b) => b.y1 > o.y0 && b.y0 < o.y1 + 1.8
        && Math.hypot(b.x - o.x, b.z - o.z) < o.r + b.r + 0.35));
      record('Jetpack: all mushroom crowns clear the landmarks', caps.length === 54 && !obstructed.length,
        `${caps.length} caps · blocked IDs [${obstructed.map((o) => o.mushroom).join(', ')}]`);
      const lead = fauna.herd.members[0].pos;
      controls.teleport(groundAt(lead.x + 16, lead.z), 0);
      simStep(0.02);
      const strider = fauna.obstacles.find((o) => o.species === 'strider' && o.part === 'body');
      const blocked = !controls.canStandAt(strider.x, strider.y, strider.z);
      const back = controls.floorAt(strider.x, strider.z, { near: strider.y1 + 1 });
      controls.teleport(new THREE.Vector3(strider.x, back, strider.z), 0);
      let stable = true;
      for (let i = 0; i < 15; i++) {
        simStep(0.03);
        const p = controls.pos;
        stable &&= controls.grounded && controls.canStandAt(p.x, p.y, p.z) && controls.regionAt(p.x, p.z, p.y)?.species === 'strider';
      }
      record('Wildlife: the moving Strider supports a rider', blocked && stable, controls.pos.toArray().join(', '));
    } else {
      record('Living plains present in the speedrun context', false, 'fauna/leviathan missing');
    }

    // New expedition must fully tear down toy/life state — the exact path the
    // menu's "New expedition" and the panel's "Reset All" use. The mid-run state
    // is deliberately dirty (everything was exercised above), so a pristine
    // post-reset state proves the path actually did all of this:
    if (typeof resetExpedition === 'function') {
      const pristineState = () => ({
        zones: codex.zones.size === 0,
        milestones: codex.milestones.size === 0,
        roverBestSec: codex.roverBestSec === null,
        circuitMedals: codex.circuitMedals.size === 0,
        orbBest: codex.orbBest === 0,
        orbBestStreak: codex.orbBestStreak === 0,
        synthCalibrated: !codex.synthCalibrated,
        hullNodes: codex.hullNodes.size === 0,
        songs: codex.songs.size === 0,
        roosts: codex.roosts.size === 0 && !codex.logs.has('canopy'),
        fieldKit: codex.gear.size === 0 && codex.upgrades.size === 0 && codex.caches.size === 0 && Object.keys(codex.pack).length === 0,
        gear: !gear?.tool && gear?.caches.every((c) => !c.isOpen) && controls.jetBurn === 3.6,
        deposits: deposits?.pristine,
        wardens: wardens?.pristine,
        leviathan: leviathan?.state === 'far' && getSun() === settings.sun,
        finale: !finale?.active,
        finaleActive: !sound?.finaleActive,
        harmonicDawn: !starship?.harmonicDawn,
        coffeeMug: !life?.coffeeMug.visible,
        mining: !life?.miningActive && !life?.miningRig.laser.visible,
        podHolo: life?.podHolo?.name === 'SERATH MESA TOPOGRAPHY',
        circuit: !circuit?.active && circuit?.nextIndex === 0 && circuit?.elapsed === 0 && circuit?.bestSec === null,
        synth: synth?.mode === 'free' && synth?.round === 0 && synth?.inputSeq.length === 0,
        orbs: orbs?.orbs.every((o) => o.group.position.distanceTo(o.home) <= 0.01 && o.scoreCooldown === 0 && !o.burstMesh.visible),
        echoShards: codex.echoShards.size === 0 && (echoShards?.collectedCount === 0) && echoShards.shards.every((s) => s.group.visible),
        starcatch: codex.starCatches.size === 0 && (life?.cosmicSky?.etchCount() ?? 0) === 0,
        signalBell: codex.resonance.size === 0 && (bell?.pristine ?? false),
        // The Signal Ridge beacon is a persistent world state — a fresh
        // expedition must disarm it completely.
        signalRidge: outside?.beacon ? (!outside.beacon.isHeld() && !outside.beacon.ring?.visible && !outside.beacon.beam?.visible) : true,
        // The Choir Spire is a persistent world state too — a fresh expedition must disarm it.
        spire: outside?.spire ? (!outside.spire.isHeld() && !outside.spire.beam?.visible && !outside.spire.pulseRings?.some((m) => m.visible)) : true,
        // The Piezo Cavity is a derived world state — a fresh expedition must leave it dark and faint.
        cavity: outside?.cavity ? (!outside.cavity.ring?.visible && !outside.cavity.beam?.visible && !outside.cavity.pool?.visible && outside.cavity.resonance < 0.001) : true,
        // The Meridian Lens is a persistent world state too — a fresh expedition must disarm it.
        lens: outside?.lens ? (!outside.lens.isHeld() && !outside.lens.ring?.visible && !outside.lens.beam?.visible && !outside.lens.daisRing?.visible) : true,
        // The Windvane is derived — a fresh expedition must leave it idle.
        windvane: outside?.windvane ? (!outside.windvane.ring?.visible && !outside.windvane.snapping()) : true,
        // The Hollow Spire is a persistent world state — a fresh expedition must disarm it.
        hollow: outside?.hollow ? (!outside.hollow.isHeld() && !outside.hollow.ring?.visible && !outside.hollow.beam?.visible && !outside.hollow.collar?.visible) : true,
        // The Driftstones are a derived world state — a fresh expedition must
        // leave the circle dark and quiet.
        driftstones: outside?.drift ? (!outside.drift.ring?.visible) : true,
        // The Dusk Gate is a derived world state — a fresh expedition must
        // leave the way dark and quiet.
        duskgate: outside?.gate ? (!outside.gate.ring?.visible) : true,
        // The Wayside Shelter is a derived world state — a fresh expedition must
        // leave the rest dark and quiet.
        shelter: outside?.shelter ? (!outside.shelter.ring?.visible) : true,
        // The Dry Well is a derived world state — a fresh expedition must leave
        // the well dark and quiet.
        well: outside?.well ? (!outside.well.ring?.visible) : true,
        // The Pale Crag is a derived world state — a fresh expedition must leave
        // the crag dark and quiet.
        crag: outside?.crag ? (!outside.crag.ring?.visible) : true,
        // The Amber Cairn is a derived world state — a fresh expedition must
        // leave the cairn dark and quiet.
        cairn: outside?.cairn ? (!outside.cairn.ring?.visible) : true,
        // The Gale Horn is a derived world state — a fresh expedition must
        // leave the horn dark and quiet, the lip dim, and any in-flight gust
        // cancelled.
        horn: outside?.horn ? (!outside.horn.ring?.visible && (outside.horn.rimMat?.opacity ?? 0.12) === 0.12) : true,
        // The Windharp is a derived world state — a fresh expedition must
        // leave the reeds at rest: ring dark, veil dim, glow gone.
        harp: outside?.harp ? (!outside.harp.ring?.visible && (outside.harp.rimMat?.opacity ?? 0.12) === 0.12) : true,
        // The Dust Bell is a derived world state — a fresh expedition must
        // leave the ring dark, the rim veil dim and the exhale settled.
        dustBell: outside?.bell ? (!outside.bell.ring?.visible && (outside.bell.rimMat?.opacity ?? 0.12) === 0.12 && !outside.bell.motes?.some((m) => m.visible)) : true,
        // The Hearth is a derived world state — a fresh expedition must
        // leave the ring dark, the rim veil dim and the stoke burst settled.
        hearth: outside?.hearth ? (!outside.hearth.ring?.visible && (outside.hearth.rimMat?.opacity ?? 0.12) === 0.12 && !outside.hearth.motes?.some((m) => m.visible)) : true,
        // The Sunstalk is a derived world state — a fresh expedition must
        // leave the ring dark, the veil dim and the pollen burst settled.
        sunstalk: outside?.sunstalk ? (!outside.sunstalk.ring?.visible && (outside.sunstalk.rimMat?.opacity ?? 0.12) === 0.12 && !outside.sunstalk.motes?.some((m) => m.visible)) : true,
        // The Survey Kite is a derived world state — a fresh expedition
        // must leave the ring dark, the halo dim and the lift settled.
        kite: outside?.kite ? (!outside.kite.ring?.visible && (outside.kite.haloMat?.opacity ?? 0.10) === 0.10 && Math.abs((outside.kite.canopyGroup?.position?.y ?? 0) - 4.78) < 0.001) : true,
        // The Starwell is a derived world state — a fresh expedition must
        // leave the ring dark, the halo dim and the look burst settled.
        starwell: outside?.starwell ? (!outside.starwell.ring?.visible && (outside.starwell.haloMat?.opacity ?? 0.10) === 0.10 && !outside.starwell.motes?.some((m) => m.visible)) : true,
        // The Hourglass is a derived world state — a fresh expedition must
        // leave the ring dark, the halo dim and the read burst settled.
        hourglass: outside?.hourglass ? (!outside.hourglass.ring?.visible && (outside.hourglass.haloMat?.opacity ?? 0.10) === 0.10 && !outside.hourglass.motes?.some((m) => m.visible)) : true,
        // The Sage Tree is a derived world state — a fresh expedition must
        // leave the ring dark, the halo dim and the stir burst settled.
        sagetree: outside?.sagetree ? (!outside.sagetree.ring?.visible && (outside.sagetree.haloMat?.opacity ?? 0.08) === 0.08 && !outside.sagetree.motes?.some((m) => m.visible)) : true,
        // The Glowcap Ring is a derived world state — a fresh expedition must
        // leave the ring dark, the halo dim and the wake burst settled.
        glowcap: outside?.glowcap ? (!outside.glowcap.ring?.visible && (outside.glowcap.haloMat?.opacity ?? 0.10) === 0.10 && !outside.glowcap.motes?.some((m) => m.visible)) : true,
        // The Moth Roost is a derived world state — a fresh expedition must
        // leave the ring dark and the halo dim.
        roost: outside?.roost ? (!outside.roost.ring?.visible && (outside.roost.haloMat?.opacity ?? 0.07) === 0.07 && (outside.roost.rimVeilMat?.opacity ?? 0.12) === 0.12) : true,
        // The Compass is a derived world state — a fresh expedition must
        // leave the ring dark and the halo dim.
        compass: outside?.compass ? (!outside.compass.ring?.visible && (outside.compass.haloMat?.opacity ?? 0.09) === 0.09 && (outside.compass.rimVeilMat?.opacity ?? 0.12) === 0.12) : true,
        // The Orrery is a derived world state — a fresh expedition must
        // leave the ring dark and the halo dim.
        orrery: outside?.orrery ? (!outside.orrery.ring?.visible && (outside.orrery.haloMat?.opacity ?? 0.10) === 0.10 && (outside.orrery.rimVeilMat?.opacity ?? 0.12) === 0.12) : true,
        // The Lantern Post is a derived world state — a fresh expedition
        // must leave the ring dark, the halo dim and the veil at rest.
        lanternpost: outside?.lanternpost ? (!outside.lanternpost.ring?.visible && Math.abs((outside.lanternpost.haloMat?.opacity ?? 0.14) - 0.14) < 0.001 && (outside.lanternpost.rimVeilMat?.opacity ?? 0.12) === 0.12) : true,
        // The Chime Tree is a derived world state — a fresh expedition must
        // leave the ring dark, the halo dim and the veil at rest.
        chimetree: outside?.chimetree ? (!outside.chimetree.ring?.visible && Math.abs((outside.chimetree.haloMat?.opacity ?? 0.10) - 0.10) < 0.001 && (outside.chimetree.rimVeilMat?.opacity ?? 0.12) === 0.12) : true,
        // The Fossil Ribcage is a derived world state — a fresh expedition
        // must leave the ring dark, the halo dim, the veil at rest and the ribs
        // at rest.
        ribcage: outside?.ribcage ? (!outside.ribcage.ring?.visible && Math.abs((outside.ribcage.haloMat?.opacity ?? 0.10) - 0.10) < 0.001 && (outside.ribcage.rimVeilMat?.opacity ?? 0.12) === 0.12 && outside.ribcage.ribs?.every((r) => (r.mat?.emissive?.r ?? 0) <= 0.2)) : true,
        // The Stillwater Lagoon is a derived world state — a fresh expedition
        // must leave the ripple dark and quiet, the veil dim.
        lagoon: outside?.lagoon ? (!outside.lagoon.ring?.visible && (outside.lagoon.rimVeilMat?.opacity ?? 0.12) === 0.12) : true,
        // The Serath Wind Drift must be fully faded and hidden on a fresh
        // expedition — no mote drifting over the world before the player steps out.
        windDrift: life ? (!life.dustFront?.visible && (life.dustFrontOpacity ?? 0) === 0) : true,
        // Vehicles must be parked in their boot spots with no leftover state.
        roverParked: rover && Math.hypot(rover.x - rover.home.x, rover.z - rover.home.z) < 0.01 && rover.speed === 0 && rover.throttle === 0 && !rover.headlights && !(rover.headlightGroup && rover.headlightGroup.visible) && rover.pitch === 0 && rover.roll === 0,
        shuttleParked: shuttle && shuttle.landed && !shuttle.docked && !shuttle.autopilot && shuttle.thrust === 0 && shuttle.boostTimer === 0 && shuttle.gearOpen === 1 && !shuttle.cockpit && !shuttle.spotlight && !(shuttle.spotlightGroup && shuttle.spotlightGroup.visible) && shuttle.group.position.distanceTo(shuttle.homePos) < 0.01,
        rampDeployed: ship && Math.abs(ship.deployed - 1) < 0.001,
        // The finale must not leave the ship glowing or overdriven.
        coreBaseline: starship && starship.coreMode === 'CRUISE',
        moodBaseline: starship && starship.shipMood === 'STANDARD',
        // The photo ledger must be fresh — the speedrun just captured photos.
        photoReset: typeof getPhotoCount === 'function' ? getPhotoCount() === 0 : false,
        photoChip: ui?.photoCount?.textContent === '0 PHOTOS',
      });
      const before = pristineState();
      const hadDirtyState = Object.values(before).some((ok) => !ok);
      resetExpedition();
      const after = pristineState();
      const failed = Object.entries(after).filter(([, ok]) => !ok).map(([key]) => key);
      record(
        'Reset: New expedition tears down pristine state',
        failed.length === 0 && hadDirtyState,
        failed.length ? `post-reset: ${failed.join(', ')}` : hadDirtyState ? 'torn down: codex/finale/toys/life' : 'already pristine (nothing to reset!)',
      );
    }

    // =========================================================================
    // 5. FAST TRAVEL COVERAGE
    // =========================================================================
    const fastTravels = [
      ['starship', 'concourse'],
      ['bridge', 'bridge'],
      ['engineering', 'engineering'],
      ['hydroponics', 'hydroponics'],
      ['flightDeck', 'flightDeck'],
      ['hall', 'hallway'],
      ['pod', 'pod'],
      ['bay', 'bay'],
    ];
    for (const [dest, expectedZone] of fastTravels) {
      goTo(dest);
      await waitFadeClear();
      record(`Fast Travel: ${dest}`, controls.zone === expectedZone, `zone=${controls.zone}`);
    }

    // Audio: the fast-travel cue must fire through the real goTo() path — the
    // same path the Fast Travel panel and mission guides trigger — not just
    // when the transit pad action is used. The jump is same-realm (bay ->
    // camp), so there is no fade to wait for; the cue is observed in-flight.
    let fastTravelCue = null;
    let fastTravelPristine = false;
    try {
      await ensureAudioRunning();
      if (sound && typeof sound.play === 'function') {
        const played = [];
        const orig = sound.play;
        sound.play = (name, opts) => { played.push(name); return orig.call(sound, name, opts); };
        fastTravelPristine = true;
        goTo('camp');
        fastTravelCue = played.includes('fastTravel') ? 'synthesized' : `not-played:${played.join(',') || 'none'}`;
      } else {
        fastTravelCue = 'sound unavailable';
      }
    } catch (err) {
      fastTravelCue = String(err?.message || err);
    } finally {
      if (fastTravelPristine) delete sound.play;
    }
    record(
      'Audio: fast travel cue fires via the real goTo path',
      fastTravelCue === 'synthesized',
      fastTravelCue === 'synthesized' ? '' : fastTravelCue,
    );
    // Restore the same end state the fast-travel loop left us in before the
    // coverage assertions run (no fade: bay and camp are both on the surface).
    goTo('bay');
    await waitFadeClear();

    // =========================================================================
    // 6. COVERAGE ASSERTIONS (Every zone & every unique interactable covered!)
    // =========================================================================
    const allStarshipZoneIds = ZONES.map((z) => z.id);
    const missedZones = allStarshipZoneIds.filter((id) => !visitedZones.has(id));
    record(
      'Coverage: all 21 Shearwater zones physically walked',
      missedZones.length === 0,
      missedZones.length ? `missed: ${missedZones.join(', ')}` : `${allStarshipZoneIds.length}/${allStarshipZoneIds.length} zones`,
    );

    const uniqueInteractables = interactables.items
      .map((it) => it.id)
      .filter((id) => !id.startsWith('crystal-'));
    const missedInteractables = uniqueInteractables.filter((id) => !interactedIds.has(id));
    const doorMeshes = [...(room?.doors || []), ...(starship?.doors || [])].map((d) => d.mesh || d.group || d);
    const clearance = auditScreenClearance(scene, screens, mats, { skip: doorMeshes });
    record(
      'Render: no geometry clipping in front of any screen',
      clearance.screenTris > 0 && clearance.problems.length === 0,
      clearance.problems.length ? `${clearance.problems.length} blocked: ${clearance.problems.slice(0, 40).join(' · ')}` : `${clearance.screenTris} screen triangles clear`,
    );
    record(
      'Coverage: all unique world interactables triggered',
      missedInteractables.length === 0,
      missedInteractables.length ? `missed: ${missedInteractables.join(', ')}` : `${uniqueInteractables.length}/${uniqueInteractables.length} + crystal`,
    );
  } catch (err) {
    record('Unhandled speedrun exception', false, err?.stack || String(err));
  } finally {
    controls.resetInput();
    controls.hurry = false;
  }

  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  const elapsedMs = Math.round(performance.now() - started);
  if (hud) hud.finish(passed, failed, elapsedMs);

  const report = { ok: failed === 0, passed, failed, total: checks.length, elapsedMs, checks };
  window.__speedrunReport = report;
  return report;
}
