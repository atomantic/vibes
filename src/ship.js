import * as THREE from 'three';
import { wallFrame, decorateWall, screen } from './greebles.js';
import { noGlow, mergeGeometries } from './builder.js';
import { loadGLB, parseGLB, scheduleInkEdges } from './glbLoader.js';
import { getShipClass, getShipTheme } from './ships.js';
import { fitAirframe, mergeSurfaces } from './shipDetail.js';
import { bakeHull, hullSpan } from './shipHull.js';

// Playable starship on the landing pad & in orbital flight.
// Exterior hull is a sculpted Blender 5.x GLB swapped live between three
// No Man's Sky-inspired classes (Fighter, Explorer, Hauler) with 5 live livery
// paint themes, wrapping seamlessly around a walkable interior cabin & cockpit
// with 3 live telemetry screens, telescoping boarding ramp, and retractable gear.
// Local space: +X nose forward, +Y up, +Z starboard.

function createShipMaterialBank(toon, themeId) {
  const theme = getShipTheme(themeId);
  const makeToon = (color) => (toon
    ? toon.make({ color })
    : new THREE.MeshToonMaterial({ color }));
  return {
    hull: makeToon(theme.hull),
    dark: makeToon(theme.dark),
    accent: makeToon(theme.accent),
    paint: makeToon(theme.id === 'kestrel' ? 0xfa5427 : theme.accent),
    hot: new THREE.MeshBasicMaterial({ color: 0xfffcdf, fog: false }),
    metal: makeToon(theme.metal),
    canopy: noGlow(new THREE.MeshBasicMaterial({
      color: theme.canopy,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    })),
    glow: new THREE.MeshBasicMaterial({ color: theme.glow, fog: false }),
    ink: new THREE.LineBasicMaterial({ color: 0x241c2e }),
  };
}

function applyThemeToBank(bank, themeId) {
  const theme = getShipTheme(themeId);
  bank.hull.color.setHex(theme.hull);
  bank.dark.color.setHex(theme.dark);
  bank.accent.color.setHex(theme.accent);
  bank.paint.color.setHex(theme.id === 'kestrel' ? 0xfa5427 : theme.accent);
  bank.metal.color.setHex(theme.metal);
  bank.canopy.color.setHex(theme.canopy);
  bank.glow.color.setHex(theme.glow);
}

function makeMaterialMapper(bank) {
  return (matName) => {
    const n = (matName || '').toLowerCase();
    if (n.includes('glow')) return { material: bank.glow, layer: 1, ink: false };
    if (n.includes('canopy')) return { material: bank.canopy, layer: 0, ink: false };
    if (n.includes('accent')) return { material: bank.accent, layer: 0, ink: true };
    if (n.includes('dark')) return { material: bank.dark, layer: 0, ink: true };
    if (n.includes('metal')) return { material: bank.metal, layer: 0, ink: true };
    return { material: bank.hull, layer: 0, ink: true };
  };
}

export function buildShip(scene, {
  builder: b,
  mats,
  toon = null,
  rng: r,
  screens = null,
  shipClass = 'fighter',
  shipTheme = 'kestrel',
  autoLoad = false,
  lightPool = null,
}, at) {
  const obstacles = [];
  const allowed = [];
  const sMat = (key, fallback) => (screens?.[key]?.material) || fallback;

  // --- Walkable interior cabin & cockpit shell (tucked cleanly inside Blender GLB exterior)
  // Floor & cabin ceiling (cockpit ceiling is open under the sculpted curved glass canopy)
  b.box(11.6, 0.28, 5.2, mats.hullDark, -2.8, 0.26, 0);
  b.box(11.6, 0.18, 5.2, mats.hull, -2.8, 3.36, 0);
  b.box(1.6, 0.28, 0.5, mats.hullDark, 1.3, 0.26, 2.8); // hatch threshold
  // Inner cabin wall liners (z = +-2.72, completely inside GLB outer cladding at |z| >= 2.82)
  b.box(11.8, 3.2, 0.22, mats.hull, -2.9, 1.85, -2.72);
  // Starboard side has the hatch doorway opening at x 0.5..2.1
  b.box(9.2, 3.2, 0.22, mats.hull, -4.2, 1.85, 2.72);
  b.box(0.85, 3.2, 0.22, mats.hull, 2.55, 1.85, 2.72);
  b.box(1.6, 0.85, 0.22, mats.hull, 1.3, 2.98, 2.72);
  b.box(0.24, 3.2, 5.6, mats.hull, -8.72, 1.85, 0);
  // Cockpit floor & low coaming walls (canopy arches cleanly over the top)
  b.box(5.6, 0.28, 5.2, mats.hullDark, 5.8, 0.26, 0);
  b.box(5.8, 1.9, 0.22, mats.hull, 5.9, 1.15, -2.72);
  b.box(5.8, 1.9, 0.22, mats.hull, 5.9, 1.15, 2.72);
  b.box(0.24, 1.9, 5.6, mats.hull, 8.72, 1.15, 0);

  // --- Hatch doorway frame (starboard, facing the outpost pad)
  b.box(0.26, 2.85, 0.44, mats.frame, 0.5, 1.5, 2.86);
  b.box(0.26, 2.85, 0.44, mats.frame, 2.1, 1.5, 2.86);
  b.box(2.1, 0.26, 0.44, mats.frame, 1.3, 2.55, 2.86);
  b.box(0.6, 0.06, 0.06, mats.lightWarm, 1.3, 2.4, 3.04, { ink: false });

  // Walkable hatch threshold & boarding ramp down to pad
  allowed.push({ x0: 0.5, x1: 2.1, z0: 2.2, z1: 3.0, y: 0.4, zone: 'cabin', surface: 'hull' });
  allowed.push({
    x0: 0.5, x1: 2.1, z0: 3.0, z1: 6.9,
    y: (x, z) => 0.4 - 1.7 * Math.min(1, Math.max(0, (z - 2.8) / 4)),
    zone: 'outdoors', surface: 'grate',
  });
  // Resolve against the currently mounted hull, including during async class swaps.
  const profiles = new WeakMap();
  obstacles.push({
    x0: -16, x1: 18, z0: -16, z1: 16, y0: -2, y1: 9, zone: 'outdoors', surface: 'hull',
    span: (x, z, margin) => hullSpan(profiles.get(hullRoot.children[0]), x, z, margin),
  });

  // --- Interior cabin & cockpit dressing (unchanged layout & screen clearance!)
  const inPort = { matrix: wallFrame(new THREE.Vector3(0, 0, -2.58), 0), uMin: -8.4, uMax: 2.6, vMin: 0.7, vMax: 3.1, exclude: [[-7.5, -4.5, 0.4, 2.4]] };
  const inStar = { matrix: wallFrame(new THREE.Vector3(0, 0, 2.58), Math.PI), uMin: -2.6, uMax: 8.4, vMin: 0.7, vMax: 3.1, exclude: [[-2.4, -0.2, 0.4, 2.9]] };
  screen(b, mats, r, inPort, 0.5, 2.1, 1.1, 0.8, 1);
  inPort.exclude.push([-0.2, 1.2, 1.6, 2.6]);
  decorateWall(b, mats, r, inPort, { density: 0.55, cell: 0.9 });
  decorateWall(b, mats, r, inStar, { density: 0.55, cell: 0.9 });

  // Floor guide strips & kick plates
  for (const z of [-2.45, 2.45]) b.box(17, 0.02, 0.07, mats.light, 0, 0.41, z, { ink: false });
  b.box(11.6, 0.3, 0.08, mats.dark, -3, 0.55, -2.56);

  // Bunks on the port wall
  for (const y of [0.95, 1.95]) {
    b.box(2.6, 0.22, 0.9, mats.ledge, -6, y, -2.1);
    b.box(2.6, 0.08, 0.9, mats.panelDark, -6, y + 0.15, -2.1);
  }
  b.box(0.1, 2.2, 0.9, mats.frame, -7.35, 1.5, -2.1);
  obstacles.push({ x0: -7.4, x1: -4.6, z0: -2.6, z1: -1.6, y0: 0.2, y1: 3.2 });

  // Lockers at the rear bulkhead
  for (let i = 0; i < 4; i++) b.box(0.5, 2.2, 1.0, mats.panelDark, -8.3, 1.5, -1.8 + i * 1.2);
  obstacles.push({ x0: -8.6, x1: -8.0, z0: -2.6, z1: 2.6, y0: 0.2, y1: 3.2 });

  // Galley table
  b.box(1.4, 0.08, 0.9, mats.ledge, -2.5, 1.2, 1.9);
  b.box(0.12, 0.8, 0.12, mats.frame, -2.5, 0.8, 1.9);
  obstacles.push({ x0: -3.2, x1: -1.8, z0: 1.4, z1: 2.6, y0: 0.2, y1: 3.2 });

  // Cockpit console, 3 live telemetry screens, and pilot seats
  b.box(1.1, 0.9, 5.0, mats.panelDark, 8.1, 0.85, 0);
  b.box(1.3, 0.08, 5.2, mats.ledge, 8.1, 1.32, 0);
  const cockpitScreens = [
    sMat('bayVehicles', mats.screens[0]),
    sMat('bridgeOrbit', mats.screens[1]),
    sMat('bridgeShuttle', mats.screens[2]),
  ];
  for (let i = 0; i < 3; i++) {
    b.box(0.1, 0.55, 1.1, mats.screenBody, 7.55, 1.75, -1.5 + i * 1.5);
    b.plane(1.0, 0.45, cockpitScreens[i], 7.49, 1.75, -1.5 + i * 1.5, { rotY: -Math.PI / 2 });
  }
  // Sight hood and switch banks sit behind the three live screens, low
  // enough to keep the railgun sight line clear even under head lag.
  b.box(0.83, 0.36, 4.68, mats.screenBody, 8.35, 2.16, 0);
  b.box(0.52, 0.22, 4.44, mats.dark, 8.32, 2.43, 0, { rotZ: 0.15 });
  b.box(0.22, 0.18, 1.04, mats.screenBody, 8.15, 2.49, 0);
  for (const side of [-1, 1]) {
    b.box(0.2, 0.89, 0.14, mats.frame, 8.05, 2.62, 2.04 * side, { rotX: -side * 0.16, rotZ: -0.25 });
    b.box(0.12, 0.35, 0.1, mats.lightWarm, 7.99, 2.72, 2.03 * side, { rotZ: -0.25, ink: false });
    b.box(0.32, 0.13, 1.25, mats.dark, 8.26, 2.55, side * 1.25, { rotZ: 0.22 });
    for (let i = 0; i < 6; i++) {
      const z = side * (0.76 + 0.19 * i);
      b.box(0.14, 0.045, 0.115, i === 5 ? mats.lightWarm : mats.light, 8.1, 2.55, z, { rotZ: 0.22, ink: false });
      b.box(0.18, 0.088, 0.12, mats.frame, 8.04, 2.38, z, { rotZ: i % 3 ? 0.16 : -0.28 });
    }
    b.box(0.21, 0.15, 0.14, mats.rust, 8.08, 2.49, side * 0.51, { rotZ: -0.15 });
  }
  obstacles.push({ x0: 7.4, x1: 8.8, z0: -2.6, z1: 2.6, y0: 0.2, y1: 3.2 });
  for (const z of [-1.1, 1.1]) {
    b.box(0.7, 0.12, 0.7, mats.rust, 6.3, 0.95, z);
    b.box(0.2, 0.6, 0.7, mats.rust, 5.95, 1.35, z);
    b.cyl(0.08, 0.1, 0.5, 8, mats.frame, 6.3, 0.65, z);
    obstacles.push({ x: 6.3, z, r: 0.35, y0: 0.2, y1: 3.2 });
  }
  allowed.unshift(
    { x0: -7.9, x1: 3.2, z0: -2.3, z1: 2.3, y: 0.4, zone: 'cabin', surface: 'hull' },
    { x0: 3.2, x1: 8.5, z0: -2.3, z1: 2.3, y: 0.4, zone: 'cockpit', surface: 'hull' },
  );

  const group = b.finish(scene);
  group.position.copy(at);
  group.updateMatrixWorld(true);

  // The thrust strip on the upper coaming moves with actual engine load.
  const throttle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.055, 0.78), mats.light);
  throttle.layers.set(1);
  throttle.position.set(8.02, 2.52, 0);
  group.add(throttle);

  // --- Sculpted Blender Starship Exterior Hull Mount (live-swappable Fighter / Explorer / Hauler)
  const bank = createShipMaterialBank(toon, shipTheme);
  const defaultMap = makeMaterialMapper(bank);
  const fighterMap = makeMaterialMapper({ ...bank, accent: bank.paint });
  const mapFor = (id) => id === 'fighter' ? fighterMap : defaultMap;
  const hullRoot = new THREE.Group();
  hullRoot.name = 'StarshipHullRoot';
  group.add(hullRoot);

  const modelCache = new Map();
  const emitters = new Map();
  const pendingLoads = new Map();
  let activeClassId = getShipClass(shipClass).id;
  let activeThemeId = getShipTheme(shipTheme).id;

  // --- Articulated telescoping boarding ramp & folding handrails
  const inkMat = bank.ink;
  const addInked = (parent, geo, mat, x, y, z, angle = 40) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    const ink = new THREE.LineSegments(new THREE.EdgesGeometry(geo, angle), inkMat);
    ink.layers.set(1);
    m.add(ink);
    parent.add(m);
    return m;
  };

  const rampPivot = new THREE.Group();
  rampPivot.position.set(1.3, 0.4, 2.8);
  addInked(rampPivot, new THREE.BoxGeometry(1.7, 0.18, 2.15), bank.dark, 0, -0.09, 1.075);
  const rampOuter = new THREE.Group();
  addInked(rampOuter, new THREE.BoxGeometry(1.54, 0.14, 2.25), bank.dark, 0, -0.1, 1.125);
  rampOuter.position.set(0, 0, 2.1);
  rampPivot.add(rampOuter);
  const rails = new THREE.Group();
  for (const sx of [-0.86, 0.86]) {
    addInked(rails, new THREE.BoxGeometry(0.06, 0.85, 4.25), bank.metal, sx, 0.42, 2.15);
  }
  rampPivot.add(rails);
  group.add(rampPivot);

  // --- Retractable heavy hydraulic landing gear struts
  const gearGroup = new THREE.Group();
  const legGeo = new THREE.CylinderGeometry(0.18, 0.24, 1.35, 10);
  const footGeo = new THREE.CylinderGeometry(0.62, 0.78, 0.18, 12);
  for (const [x, z] of [[-6.8, -2.5], [-6.8, 2.5], [6.8, -2.5], [6.8, 2.5]]) {
    addInked(gearGroup, legGeo, bank.dark, x, -0.65, z, 55);
    addInked(gearGroup, footGeo, bank.metal, x, -1.3, z, 60);
  }
  group.add(gearGroup);

  let deployed = 1;
  const setDeployed = (v) => {
    deployed = Math.max(0, Math.min(1, v));
    const ext = Math.max(0, Math.min(1, (deployed - 0.45) / 0.55));
    const swing = Math.max(0, Math.min(1, deployed / 0.55));
    const smoothSwing = swing * swing * (3 - 2 * swing);
    const smoothExt = ext * ext * (3 - 2 * ext);
    rampOuter.position.z = 0.02 + smoothExt * 2.08;
    rampOuter.visible = smoothExt > 0.04;
    rails.scale.y = Math.max(0.01, smoothExt);
    rails.visible = smoothExt > 0.05;
    rampPivot.rotation.x = -Math.PI / 2 + smoothSwing * (Math.PI / 2 + 0.4);

    const gearSmooth = deployed * deployed * (3 - 2 * deployed);
    gearGroup.position.y = (1 - gearSmooth) * 1.35;
    gearGroup.visible = gearSmooth > 0.06;
  };
  setDeployed(1);

  // Interior cabin lights ride with the ship
  for (const x of [-4, 6]) {
    if (lightPool) {
      lightPool.register({
        position: [x, 3.0, 0],
        color: 0xffe9d2,
        intensity: 10,
        distance: 11,
        decay: 2,
        priority: 3,
        parent: group,
      });
    } else {
      const l = new THREE.PointLight(0xffe9d2, 10, 11, 2);
      l.position.set(x, 3.0, 0);
      group.add(l);
    }
  }

  // Toggleable nose searchlight beam (L key in flight)
  const spotlight = new THREE.Group();
  const sBeamGeo = new THREE.ConeGeometry(7.5, 42, 16, 1, true);
  sBeamGeo.rotateZ(Math.PI / 2);
  sBeamGeo.translate(21, 0, 0);
  const sBeam = new THREE.Mesh(sBeamGeo, mats.beam);
  sBeam.position.set(14.6, 1.25, 0);
  sBeam.layers.set(1);
  spotlight.add(sBeam);
  spotlight.visible = false;
  group.add(spotlight);

  // Multi-nozzle dynamic rear ion thruster plumes (up to 4 nozzles, positioned per ship class!)
  const MAX_PLUMES = 4;
  const plumeOuterGeo = new THREE.ConeGeometry(0.78, 4.8, 12);
  plumeOuterGeo.rotateZ(Math.PI / 2);
  plumeOuterGeo.translate(-2.4, 0, 0);
  const plumeCoreGeo = new THREE.ConeGeometry(0.38, 3.2, 10);
  plumeCoreGeo.rotateZ(Math.PI / 2);
  plumeCoreGeo.translate(-1.6, 0, 0);
  const plumeOuterMat = new THREE.MeshBasicMaterial({ color: 0xffb070, transparent: true, opacity: 0.78, fog: false, depthWrite: false });
  const plumeCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff4d8, transparent: true, opacity: 0.92, fog: false, depthWrite: false });
  const PLUME_CRUISE = new THREE.Color(0xffb070);
  const PLUME_BOOST = new THREE.Color(0x7ef6ff);
  const PLUME_SURGE = new THREE.Color(0xffd27a);
  const exhaustPlumes = [];
  for (let i = 0; i < MAX_PLUMES; i++) {
    const pGroup = new THREE.Group();
    const outer = new THREE.Mesh(plumeOuterGeo, plumeOuterMat);
    const core = new THREE.Mesh(plumeCoreGeo, plumeCoreMat);
    outer.layers.set(1);
    core.layers.set(1);
    pGroup.add(outer, core);
    pGroup.visible = false;
    pGroup.userData.baseScale = 1;
    pGroup.userData.active = false;
    group.add(pGroup);
    exhaustPlumes.push(pGroup);
  }

  function syncHardpoints(classId) {
    const spec = getShipClass(classId);
    const pts = spec.plumes || [];
    for (let i = 0; i < MAX_PLUMES; i++) {
      const p = exhaustPlumes[i];
      if (i < pts.length) {
        const [px, py, pz, sc = 1] = pts[i];
        p.position.set(px, py, pz);
        p.userData.baseScale = sc;
        p.userData.active = true;
      } else {
        p.userData.active = false;
        p.visible = false;
      }
    }
    if (spec.spotlight) sBeam.position.set(spec.spotlight[0], spec.spotlight[1], spec.spotlight[2]);
  }

  function mountClassModel(classId, parsed, { asyncInk = false } = {}) {
    const root = parsed.root;
    root.name = `starship_${classId}`;
    emitters.set(classId, fitAirframe(root, bank, getShipClass(classId)));
    root.traverse((obj) => {
      if (obj.isMesh && obj.layers.mask === 1) {
        obj.receiveShadow = true;
      }
    });
    profiles.set(root, bakeHull(root));

    let keepGeometries = null;
    const inkTasks = [];
    if (asyncInk) {
      keepGeometries = new Set();
      root.updateMatrixWorld(true);
      const toRoot = root.matrixWorld.clone().invert();
      for (const part of root.children) {
        if (!part.isGroup || part.name === 'Flight hardware') continue;
        for (const obj of part.children) {
          if (!obj.isMesh || obj.layers.mask !== 1 || obj.material === bank.canopy || obj.material === bank.glow) continue;
          keepGeometries.add(obj.geometry);
          inkTasks.push({
            target: root,
            geo: obj.geometry,
            inkMaterial: bank.ink,
            inkAngle: 38,
            layer: 1,
            matrix: obj.matrixWorld.clone().premultiply(toRoot),
            disposeGeo: true,
          });
        }
      }
    }

    mergeSurfaces(root, { keepGeometries });
    if (inkTasks.length) {
      const lines = [];
      root.userData.inkReady = scheduleInkEdges(inkTasks, {
        budgetMs: 4,
        onEdge: (edges) => lines.push(edges),
        finalize: () => {
          if (!lines.length) return false;
          const merged = mergeGeometries(lines);
          for (const g of lines) g.dispose();
          lines.length = 0;
          if (!merged) return false;
          const contour = new THREE.LineSegments(merged, bank.ink);
          contour.layers.set(1);
          root.add(contour);
          return false;
        },
      }).catch((err) => {
        console.warn('Optional ship ink unavailable; keeping the hull:', err);
      }).finally(() => {
        for (const g of lines) g.dispose();
        lines.length = 0;
      });
    }
    modelCache.set(classId, root);
    if (classId === activeClassId) {
      hullRoot.clear();
      hullRoot.add(root);
      group.updateMatrixWorld(true);
    }
    return root;
  }

  function loadFromBuffer(classId, buffer) {
    const id = getShipClass(classId).id;
    const parsed = parseGLB(buffer, { materialMap: mapFor(id), inkMaterial: bank.ink, inkAngle: 38, syncInk: true });
    return mountClassModel(id, parsed, { asyncInk: false });
  }

  function ensureClassLoaded(classId) {
    const spec = getShipClass(classId);
    const id = spec.id;
    if (modelCache.has(id)) return Promise.resolve(modelCache.get(id));
    if (pendingLoads.has(id)) return pendingLoads.get(id);
    if (typeof fetch !== 'function') return Promise.resolve(null);
    const promise = loadGLB(spec.glbUrl, { materialMap: mapFor(id), inkMaterial: null })
      .then((parsed) => mountClassModel(id, parsed, { asyncInk: true }))
      .catch((err) => {
        console.warn(`Starship GLB load failed for ${id}:`, err);
        return null;
      })
      .finally(() => pendingLoads.delete(id));
    pendingLoads.set(id, promise);
    return promise;
  }

  function setClass(classId) {
    const spec = getShipClass(classId);
    activeClassId = spec.id;
    syncHardpoints(activeClassId);
    if (modelCache.has(activeClassId)) {
      hullRoot.clear();
      hullRoot.add(modelCache.get(activeClassId));
      group.updateMatrixWorld(true);
    } else if (autoLoad) {
      ensureClassLoaded(activeClassId);
    }
    return spec;
  }

  function setTheme(themeId) {
    const theme = getShipTheme(themeId);
    activeThemeId = theme.id;
    applyThemeToBank(bank, activeThemeId);
    return theme;
  }

  // Initialize active class hardpoints & preload active GLB (plus idle-preload sibling classes)
  syncHardpoints(activeClassId);
  if (autoLoad && typeof fetch === 'function') {
    ensureClassLoaded(activeClassId);
  }

  // High-speed slipstream / warp streaks in ship-local space
  const STREAK_COUNT = 32;
  const streakGeo = new THREE.BoxGeometry(1, 0.055, 0.055);
  const streakMat = new THREE.MeshBasicMaterial({ color: 0xbff6ff, transparent: true, opacity: 0.22, fog: false, depthWrite: false });
  const speedLines = new THREE.InstancedMesh(streakGeo, streakMat, STREAK_COUNT);
  speedLines.layers.set(1);
  speedLines.frustumCulled = false;
  speedLines.visible = false;
  speedLines.count = 0;
  group.add(speedLines);
  const streaks = Array.from({ length: STREAK_COUNT }, (_, i) => {
    const a = (i / STREAK_COUNT) * Math.PI * 2 + (i % 5) * 0.27;
    const rad = 9.5 + (i % 7) * 2.8;
    return {
      x: ((i * 19.7) % 70) - 24,
      y: Math.sin(a) * rad + 2.2,
      z: Math.cos(a) * rad,
      len: 3.5 + (i % 4) * 1.4,
      spd: 0.85 + (i % 5) * 0.12,
    };
  });
  const _sm = new THREE.Matrix4();
  const _sc = new THREE.Color();

  const resetFlightFx = () => {
    throttle.scale.z = 0.08;
    for (const p of exhaustPlumes) { p.visible = false; p.scale.setScalar(0.01); }
    speedLines.visible = false;
    speedLines.count = 0;
  };

  const updateFlightFx = (dt, t, { thrust = 0, boosting = false, surge = false, speed = 0, space = 0, landed = false } = {}) => {
    const hot = boosting || surge;
    throttle.scale.z = Math.min(1, 0.08 + thrust * 0.82);
    throttle.material = hot ? mats.lightWarm : mats.light;
    const emitter = emitters.get(activeClassId);
    _sc.copy(emitter?.color || PLUME_CRUISE);
    if (hot) _sc.lerp(surge ? PLUME_SURGE : PLUME_BOOST, 0.48);
    plumeOuterMat.color.copy(_sc);
    const burn = Math.max(thrust, landed ? 0 : 0.22);
    for (const p of exhaustPlumes) {
      if (!p.userData.active) { p.visible = false; continue; }
      const bs = p.userData.baseScale || 1;
      const flicker = 0.82 + 0.24 * Math.sin(t * 42 + p.position.z * 1.3 + p.position.y);
      const len = burn * (hot ? 1.62 : 1.04) * flicker * bs;
      const rad = (0.3 + burn * 0.7) * (hot ? 1.05 : 0.82) * flicker * bs;
      p.scale.set(Math.max(0.01, len), Math.max(0.01, rad), Math.max(0.01, rad));
      p.visible = !landed;
    }
    const streakMix = landed ? 0 : Math.max(hot ? 0.85 : 0, Math.min(1, (speed - 62) / 140));
    if (streakMix <= 0.02) {
      speedLines.visible = false;
      speedLines.count = 0;
      return;
    }
    speedLines.visible = true;
    speedLines.count = STREAK_COUNT;
    streakMat.opacity = Math.min(0.42, 0.12 + streakMix * 0.28);
    streakMat.color.setHex(surge ? 0xffe49c : space > 0.45 ? 0xd9c2ff : 0xbff6ff);
    const flow = (55 + speed * 0.9 + (hot ? 75 : 0)) * dt;
    const lenScale = 0.7 + streakMix * 1.9;
    for (let i = 0; i < STREAK_COUNT; i++) {
      const st = streaks[i];
      st.x -= flow * st.spd;
      if (st.x < -30) st.x += 72;
      _sm.makeScale(st.len * lenScale, 1, 1).setPosition(st.x, st.y, st.z);
      speedLines.setMatrixAt(i, _sm);
    }
    speedLines.instanceMatrix.needsUpdate = true;
  };

  // Regions stay in ship-local coordinates and are resolved through the group's frame
  const framed = (reg) => ({ ...reg, frame: group });
  return {
    group,
    hullRoot,
    materials: bank,
    spotlight,
    rampPivot,
    gearGroup,
    exhaustPlumes,
    plumeOuterMat,
    speedLines,
    updateFlightFx,
    resetFlightFx,
    setClass,
    setTheme,
    ensureClassLoaded,
    loadFromBuffer,
    get shipClass() { return activeClassId; },
    get shipTheme() { return activeThemeId; },
    get spec() { return getShipClass(activeClassId); },
    get deployed() { return deployed; },
    setDeployed,
    allowed: allowed.map(framed),
    obstacles: obstacles.map(framed),
    boardLocal: new THREE.Vector3(3.0, 0.4, 0),
    cockpitLocal: { x0: 3.2, x1: 8.5 },
  };
}
