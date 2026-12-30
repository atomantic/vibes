import * as THREE from 'three';
import { noise2, clamp, lerp, damp, cameraZoomScale } from './util.js';
import { ROOM, AIRLOCK, slabWithShaft } from './room.js';
const AIRLOCK_X = (AIRLOCK.x0 + AIRLOCK.x1) / 2;
const aw = AIRLOCK.x1 - AIRLOCK.x0;
import { HALL } from './hallway.js';
import { POD } from './annex.js';
import { moteTexture, sandTexture, strataTexture, roadTexture } from './textures.js';
import { mergeGeometries, cloneUnitCone } from './builder.js';
import { scheduleInkEdges } from './glbLoader.js';
import { createMaterialRegistry } from './materials.js';
import { LANDMARKS } from './landmarks.js';
import { GEAR_EXCLUSIONS } from './gearSites.js';
import { FRONTIER_EXCLUSIONS } from './worldData.js';
import { createFieldBaker, createFieldUniforms, tintGround, growCluster, crystalMaterial, bedrock } from './field.js';
import { LAGOON, distToRoad as distToRoadPath, groundHeight } from './fieldCore.js';
import { paintRidges } from './horizon.js';

export { groundHeight };

export const PAD = { x: -4, z: -33, top: -2.25, r: 9 };

export const LANDMARK_FAR_STEP = 1 / 15 - 1e-4;
export const LANDMARK_OFF_STEP = 1 / 6 - 1e-4;
export const LANDMARK_MAX_STEP_DT = 0.25;
export const LANDMARK_NEAR_DIST = 64;
const LANDMARK_WAKE_DUR = 3.5;

const _lmFrustum = new THREE.Frustum();
const _lmProjScreen = new THREE.Matrix4();
const _lmBox = new THREE.Box3();
const _lmTmpBox = new THREE.Box3();
const _lmVec = new THREE.Vector3();

function expandLandmarkRingBounds(outBox, ring) {
  if (!ring?.isObject3D) return;
  ring.updateWorldMatrix(true, false);
  ring.getWorldPosition(_lmVec);
  let outer = ring.geometry?.parameters?.outerRadius;
  if (!(outer > 0)) {
    if (!ring.geometry?.boundingSphere) ring.geometry?.computeBoundingSphere?.();
    outer = ring.geometry?.boundingSphere?.radius ?? 3;
  }
  const maxScale = ring.userData?.maxScale ?? 6;
  const r = outer * maxScale + 1;
  outBox.min.x = Math.min(outBox.min.x, _lmVec.x - r);
  outBox.max.x = Math.max(outBox.max.x, _lmVec.x + r);
  outBox.min.y = Math.min(outBox.min.y, _lmVec.y - 1);
  outBox.max.y = Math.max(outBox.max.y, _lmVec.y + 1);
  outBox.min.z = Math.min(outBox.min.z, _lmVec.z - r);
  outBox.max.z = Math.max(outBox.max.z, _lmVec.z + r);
}

function computeLandmarkBounds(obj, outBox) {
  const cx = obj.x;
  const cy = obj.y ?? 0;
  const cz = obj.z;
  const baseR = Math.max((obj.radius ?? 6) + 4, 14);
  outBox.min.set(cx - baseR, cy - 2, cz - baseR);
  outBox.max.set(cx + baseR, cy + 14, cz + baseR);

  const expandObject = (target, padXZ = 0, padY = 0) => {
    if (!target?.isObject3D) return;
    target.updateWorldMatrix(true, true);
    _lmTmpBox.setFromObject(target);
    if (_lmTmpBox.isEmpty()) return;
    if (padXZ > 0) {
      _lmTmpBox.min.x -= padXZ;
      _lmTmpBox.max.x += padXZ;
      _lmTmpBox.min.z -= padXZ;
      _lmTmpBox.max.z += padXZ;
    }
    if (padY > 0) {
      _lmTmpBox.min.y -= padY;
      _lmTmpBox.max.y += padY;
    }
    outBox.union(_lmTmpBox);
  };

  expandObject(obj.group, 1, 1);
  expandObject(obj.daisGroup, 1, 1);
  expandObject(obj.collar, 1, 1);
  if (obj.beam?.isObject3D) {
    const swayPad = Math.max(1, (obj.beam.userData?.maxSway ?? 0.2) * 2);
    expandObject(obj.beam, swayPad, 1);
  }
  expandLandmarkRingBounds(outBox, obj.ring);
  if (Array.isArray(obj.pulseRings)) {
    for (let i = 0; i < obj.pulseRings.length; i++) expandLandmarkRingBounds(outBox, obj.pulseRings[i]);
  }
  if (Array.isArray(obj.motes)) {
    for (let i = 0; i < obj.motes.length; i++) {
      const u = obj.motes[i]?.userData;
      if (!u?.vel || !(u.dur > 0)) continue;
      const rx = Math.abs(u.vel.x) * u.dur + 1;
      const rz = Math.abs(u.vel.z) * u.dur + 1;
      const ry = Math.max(0, u.vel.y * u.dur) + 1;
      outBox.min.x = Math.min(outBox.min.x, cx - rx);
      outBox.max.x = Math.max(outBox.max.x, cx + rx);
      outBox.max.y = Math.max(outBox.max.y, cy + ry);
      outBox.min.z = Math.min(outBox.min.z, cz - rz);
      outBox.max.z = Math.max(outBox.max.z, cz + rz);
    }
  }
  if (obj.bounds) {
    const b = obj.bounds;
    if (b.min && b.max) {
      outBox.union(b);
    } else if (Number.isFinite(b.minX) && Number.isFinite(b.maxX)) {
      outBox.min.x = Math.min(outBox.min.x, b.minX);
      outBox.min.y = Math.min(outBox.min.y, b.minY);
      outBox.min.z = Math.min(outBox.min.z, b.minZ);
      outBox.max.x = Math.max(outBox.max.x, b.maxX);
      outBox.max.y = Math.max(outBox.max.y, b.maxY);
      outBox.max.z = Math.max(outBox.max.z, b.maxZ);
    }
  }
}

// Gate and throttle exterior landmark updaters by distance, camera frustum,
// and indoor/outdoor state (matching src/fauna.js step cadence) with zero
// per-frame scratch allocations.
export function createLandmarkUpdater(landmarks) {
  const n = landmarks.length;
  const accum = new Float64Array(n);
  const inView = new Uint8Array(n);
  const wake = new Float64Array(n);
  const bounds = new Float64Array(n * 6);
  const keyToIdx = new Map();
  const uTimeUniforms = [];
  for (let i = 0; i < n; i++) {
    keyToIdx.set(landmarks[i].key, i);
    const uTime = landmarks[i].obj?.uniforms?.uTime;
    if (uTime && typeof uTime.value === 'number') uTimeUniforms.push(uTime);
    computeLandmarkBounds(landmarks[i].obj, _lmBox);
    const b = i * 6;
    bounds[b] = _lmBox.min.x;
    bounds[b + 1] = _lmBox.min.y;
    bounds[b + 2] = _lmBox.min.z;
    bounds[b + 3] = _lmBox.max.x;
    bounds[b + 4] = _lmBox.max.y;
    bounds[b + 5] = _lmBox.max.z;
  }
  const frame = { t: 0, shimmer: 0, sun: 0, windSwell: 0, player: null };
  let posed = false;

  const reset = () => {
    accum.fill(0);
    inView.fill(0);
    wake.fill(0);
    posed = false;
  };

  const markHidden = () => {
    if (!posed) return;
    reset();
  };

  const wakeKey = (key, duration = LANDMARK_WAKE_DUR) => {
    const idx = keyToIdx.get(key);
    if (idx !== undefined) wake[idx] = Math.max(wake[idx], duration);
  };

  const update = (dt, { t, sun = 0, windSwell = 0, player = null, camera = null, outdoors = true } = {}) => {
    frame.t = t ?? 0;
    frame.sun = sun;
    frame.windSwell = windSwell;
    frame.player = player;

    for (let i = 0; i < uTimeUniforms.length; i++) {
      uTimeUniforms[i].value = t ?? (uTimeUniforms[i].value + dt);
    }

    const hasCam = Boolean(camera);
    if (hasCam) {
      camera.updateMatrixWorld();
      _lmProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _lmFrustum.setFromProjectionMatrix(_lmProjScreen);
    }
    const zoom = cameraZoomScale(camera);
    const nearDist = LANDMARK_NEAR_DIST * zoom;
    const nearDistSq = nearDist * nearDist;
    const eye = camera?.position ?? player;
    const forceAll = !posed;

    for (let i = 0; i < n; i++) {
      const lm = landmarks[i];
      const obj = lm.obj;
      let shimmer = 0;
      if (lm.shimmer && player) {
        const at = lm.shimmer.anchor ? obj[lm.shimmer.anchor] : obj;
        if (at) {
          const dx = at.x - player.x;
          const dz = at.z - player.z;
          const range = lm.shimmer.range;
          const dSq = dx * dx + dz * dz;
          if (dSq < range * range) {
            shimmer = clamp(1 - Math.sqrt(dSq) / range, 0, 1);
          }
        }
      }

      const b = i * 6;
      const minX = bounds[b];
      const minY = bounds[b + 1];
      const minZ = bounds[b + 2];
      const maxX = bounds[b + 3];
      const maxY = bounds[b + 4];
      const maxZ = bounds[b + 5];

      let visible = true;
      if (hasCam) {
        _lmBox.min.set(minX, minY, minZ);
        _lmBox.max.set(maxX, maxY, maxZ);
        visible = _lmFrustum.intersectsBox(_lmBox);
      }

      let near = !eye;
      if (eye) {
        const ex = eye.x;
        const ey = eye.y ?? 0;
        const ez = eye.z;
        const cx = ex < minX ? minX : (ex > maxX ? maxX : ex);
        const cy = ey < minY ? minY : (ey > maxY ? maxY : ey);
        const cz = ez < minZ ? minZ : (ez > maxZ ? maxZ : ez);
        const dx = cx - ex;
        const dy = cy - ey;
        const dz = cz - ez;
        near = dx * dx + dy * dy + dz * dz <= nearDistSq;
      }

      const wasInView = inView[i] === 1;
      const waking = wake[i] > 0;
      if (waking) wake[i] = Math.max(0, wake[i] - dt);

      const entering = visible && !wasInView;
      const fullRate = outdoors && visible && (near || shimmer > 0);
      const force = forceAll || entering || waking;
      const interval = (force || fullRate) ? 0 : (outdoors && visible) ? LANDMARK_FAR_STEP : LANDMARK_OFF_STEP;

      accum[i] += dt;
      if (force || accum[i] >= interval) {
        const stepDt = Math.min(accum[i], LANDMARK_MAX_STEP_DT);
        accum[i] = 0;
        frame.shimmer = shimmer;
        const [a, b] = lm.update;
        obj.update?.(stepDt, frame[a], frame[b]);
      }
      inView[i] = visible ? 1 : 0;
    }
    posed = true;
  };

  return { update, wake: wakeKey, reset, markHidden };
}

export function buildStars(rng) {
  const n = 2600;
  const pos = new Float32Array(n * 3);
  const nadirCut = -0.75; // ~41.4 deg from nadir
  for (let i = 0; i < n; i++) {
    let u;
    do { u = rng.range(-1, 1); } while (u < nadirCut);
    const t = rng.range(0, Math.PI * 2), rr = Math.sqrt(1 - u * u) * 880;
    pos[i * 3] = Math.cos(t) * rr; pos[i * 3 + 1] = u * 880; pos[i * 3 + 2] = Math.sin(t) * rr;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xf2ecff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
  stars.layers.set(1);
  stars.frustumCulled = false;
  stars.renderOrder = -2;
  return stars;
}

// One ink material shared by every landmark outline in the house ink colour.
const LANDMARK_INK_MAT = new THREE.LineBasicMaterial({ color: 0x241c2e });

// Every Object3D the outside API hands out (directly, in an array, or as a
// field of an entry such as { mesh, mat }). Callers and the speedrun inspect
// these individually, so the merge passes never fold them away.
function referencedObjects(api) {
  const out = new Set();
  const visit = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 6) return;
    if (v.isObject3D) { out.add(v); return; }
    if (v.isMaterial || v.isTexture || v.isBufferGeometry) return;
    for (const x of Array.isArray(v) ? v : Object.values(v)) visit(x, depth + 1);
  };
  visit(api, 0);
  return out;
}

// Every Material the outside API hands out directly or nested inside an entry
// (e.g. { mesh, mat }, glassMat, rimMat). These stay independent so callers
// and update closures never stomp on shared static materials.
function referencedMaterials(api) {
  const out = new Set();
  const visit = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 6) return;
    if (v.isMaterial) { out.add(v); return; }
    if (v.isObject3D || v.isTexture || v.isBufferGeometry) return;
    for (const x of Array.isArray(v) ? v : Object.values(v)) visit(x, depth + 1);
  };
  visit(api, 0);
  return out;
}

function attributeLayout(geometry) {
  return Object.entries(geometry.attributes)
    .map(([n, a]) => `${n}:${a.itemSize}:${a.array.constructor.name}`)
    .sort()
    .join(',');
}

function isFlatVertexColorCandidate(o, excludedMaterials) {
  const m = o.material;
  if (!m || Array.isArray(m) || excludedMaterials.has(m)) return false;
  if (!m.isMeshToonMaterial || m.transparent || m.map || m.alphaMap || m.vertexColors) return false;
  if (m.emissive && m.emissive.getHex() !== 0 && (m.emissiveIntensity ?? 1) > 0) return false;
  if (m.side !== THREE.FrontSide || !m.depthWrite || !m.fog || m.wireframe || m.flatShading) return false;
  return Boolean(o.geometry?.attributes?.position);
}

function isEmissiveVertexColorCandidate(o, excludedMaterials) {
  const m = o.material;
  if (!m || Array.isArray(m) || excludedMaterials.has(m)) return false;
  if (!m.isMeshToonMaterial || m.transparent || m.map || m.alphaMap || m.emissiveMap || m.vertexColors) return false;
  if (!m.emissive || m.emissive.getHex() === 0 || (m.emissiveIntensity ?? 1) <= 0) return false;
  if (m.side !== THREE.FrontSide || !m.depthWrite || !m.fog || m.wireframe || m.flatShading) return false;
  return Boolean(o.geometry?.attributes?.position);
}

// Clones the vertex-colored toon material and adds a per-vertex `aEmissive`
// attribute into `totalEmissiveRadiance`, preserving the toon halftone shader
// and bloom glow mask (`gl_FragColor.a`) defined in src/builder.js.
function createEmissiveVertexMaterial(baseVertexMat) {
  if (!baseVertexMat) return null;
  const m = baseVertexMat.clone();
  const baseCompile = m.onBeforeCompile;
  const baseKey = typeof m.customProgramCacheKey === 'function' ? m.customProgramCacheKey() : 'lilac-toon';
  m.onBeforeCompile = (shader, renderer) => {
    baseCompile?.call(m, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <color_pars_vertex>',
        `#include <color_pars_vertex>
        attribute vec3 aEmissive;
        varying vec3 vEmissive;`
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        vEmissive = aEmissive;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <color_pars_fragment>',
        `#include <color_pars_fragment>
        varying vec3 vEmissive;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vEmissive;`
      );
  };
  m.customProgramCacheKey = () => `${baseKey}-vertex-emissive`;
  return m;
}

// Clones a MeshToonMaterial and adds a per-instance `aInstanceEmissive`
// attribute into `totalEmissiveRadiance`, preserving the toon halftone shader
// and bloom glow mask (`gl_FragColor.a`) defined in src/builder.js.
function createInstancedEmissiveMaterial(baseMat, { color = 0xffffff, side } = {}) {
  const m = baseMat.clone();
  m.color.setHex(color);
  m.emissive.setHex(0x000000);
  if (side !== undefined) m.side = side;
  const baseCompile = m.onBeforeCompile;
  const baseKey = typeof m.customProgramCacheKey === 'function' ? m.customProgramCacheKey() : 'lilac-toon';
  m.onBeforeCompile = (shader, renderer) => {
    baseCompile?.call(m, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <color_pars_vertex>',
        `#include <color_pars_vertex>
        attribute vec3 aInstanceEmissive;
        varying vec3 vInstanceEmissive;`
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        vInstanceEmissive = aInstanceEmissive;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <color_pars_fragment>',
        `#include <color_pars_fragment>
        varying vec3 vInstanceEmissive;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vInstanceEmissive;`
      );
  };
  m.customProgramCacheKey = () => `${baseKey}-instanced-emissive`;
  return m;
}

function attachInstanceEmissive(geometry, count) {
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aInstanceEmissive', attr);
  return attr;
}

function createInstanceEmissiveProxy(attr, index, { isMaterial = false } = {}) {
  const emissive = new THREE.Color();
  return {
    isMaterial,
    emissive,
    setEmissive(hex, scalar = 1) {
      emissive.setHex(hex).multiplyScalar(scalar);
      attr.setXYZ(index, emissive.r, emissive.g, emissive.b);
    },
  };
}

// Replaces redundant static material clones across `root` with canonical
// instances from `registry`, skipping animated/referenced materials in `exclude`.
function deduplicateStaticMaterials(root, registry, exclude, baseMats) {
  const replaced = new Set();
  root.traverse((o) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    if (exclude.has(o.material)) return;
    const canon = registry.intern(o.material, { exclude });
    if (canon !== o.material) {
      replaced.add(o.material);
      o.material = canon;
    }
  });
  if (!replaced.size) return;
  const stillUsed = new Set();
  root.traverse((o) => {
    if (o.material && !Array.isArray(o.material)) stillUsed.add(o.material);
  });
  for (const m of replaced) {
    if (!stillUsed.has(m) && !baseMats.has(m) && !exclude.has(m)) m.dispose();
  }
}

// Detaches merged parts and frees their geometry. A geometry can be shared
// between parts (one prism shape for many), so it is only freed once nothing
// left under the landmark still draws it. Any geometry in `keepGeometries`
// (pending async ink) is left alive for scheduleInkEdges to dispose later.
function removeParts(root, parts, keepGeometries = null) {
  const geometries = new Set(parts.map((o) => o.geometry));
  for (const o of parts) o.removeFromParent();
  root.traverse((o) => { if (o.geometry) geometries.delete(o.geometry); });
  for (const g of geometries) {
    if (!keepGeometries?.has(g)) g.dispose();
  }
}

// True when `o` and every ancestor up to `root` are visible and none of them
// is animated, toggled or handed out (listed in `pinned`).
function isFixedPart(o, root, pinned) {
  for (let p = o; p && p !== root; p = p.parent) {
    if (pinned.has(p) || !p.visible) return false;
  }
  return true;
}

// Folds static opaque meshes under `root` that share a canonical material
// signature (and layer, draw order, and optional spatial quadrant) into merged
// meshes baked into `root` space.
function mergeStaticMeshes(root, pinned, { registry = null, exclude = null, quadrant = false, skipMaterials = null, keepGeometries = null } = {}) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const bins = new Map();
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) return;
    // Translucent parts keep their own per-object depth sort.
    if (o.material.transparent) return;
    if (skipMaterials?.has(o.material)) return;
    if (o.children.length || !isFixedPart(o, root, pinned)) return;
    const isExcluded = Boolean(exclude?.has(o.material));
    const matKey = isExcluded ? `u:${o.material.uuid}` : (registry?.signatureOf(o.material) || `u:${o.material.uuid}`);
    let qKey = '';
    if (quadrant) {
      m.multiplyMatrices(toRoot, o.matrixWorld);
      pos.setFromMatrixPosition(m);
      qKey = `${(pos.x >= 0 ? 1 : 0) + (pos.z >= 0 ? 2 : 0)}|`;
    }
    // mergeGeometries needs one attribute layout, so the layout is part of the key.
    const layout = attributeLayout(o.geometry);
    const key = `${qKey}${matKey}|${o.layers.mask}|${o.renderOrder}|${o.geometry.index ? 'i' : 'n'}|${layout}`;
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push(o);
  });
  for (const list of bins.values()) {
    if (list.length < 2) continue;
    const baked = list.map((o) => {
      m.multiplyMatrices(toRoot, o.matrixWorld);
      return o.geometry.clone().applyMatrix4(m);
    });
    const merged = mergeGeometries(baked);
    for (const g of baked) g.dispose();
    if (!merged) continue; // incompatible layouts: leave the originals in place
    removeParts(root, list, keepGeometries);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.layers.mask = list[0].layers.mask;
    mesh.renderOrder = list[0].renderOrder;
    root.add(mesh);
  }
}

// Bakes static, opaque, untextured flat MeshToonMaterial meshes across
// stationary landmarks into vertex-colored geometry partitioned into 4 spatial
// quadrants (matching the mesaBins pattern) so frustum culling stays effective.
function mergeFlatToonByQuadrant(group, roots, pinned, excludedMaterials, vertexMat, keepGeometries = null) {
  if (!vertexMat) return;
  group.updateMatrixWorld(true);
  const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const bins = new Map();
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const seen = new Set();

  for (const root of roots) {
    root.traverse((o) => {
      if (seen.has(o)) return;
      seen.add(o);
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) return;
      if (o.children.length || !isFixedPart(o, group, pinned)) return;
      if (!isFlatVertexColorCandidate(o, excludedMaterials)) return;
      m.multiplyMatrices(toGroup, o.matrixWorld);
      pos.setFromMatrixPosition(m);
      const q = (pos.x >= 0 ? 1 : 0) + (pos.z >= 0 ? 2 : 0);
      const layout = attributeLayout(o.geometry);
      const key = `${q}|${o.layers.mask}|${o.renderOrder}|${o.geometry.index ? 'i' : 'n'}|${layout}`;
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(o);
    });
  }

  for (const list of bins.values()) {
    if (list.length < 1) continue;
    const baked = list.map((o) => {
      m.multiplyMatrices(toGroup, o.matrixWorld);
      const g = o.geometry.clone().applyMatrix4(m);
      const count = g.attributes.position.count;
      const c = o.material.color;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return g;
    });
    const merged = mergeGeometries(baked);
    for (const g of baked) g.dispose();
    if (!merged) continue;
    removeParts(group, list, keepGeometries);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, vertexMat);
    mesh.layers.mask = list[0].layers.mask;
    mesh.renderOrder = list[0].renderOrder;
    group.add(mesh);
  }
}

// Bakes static, opaque, untextured emissive MeshToonMaterial meshes across
// stationary landmarks into vertex-colored + vertex-emissive (`aEmissive`)
// geometry partitioned into 4 spatial quadrants so frustum culling stays effective.
function mergeEmissiveToonByQuadrant(group, roots, pinned, excludedMaterials, baseVertexMat, keepGeometries = null, sharedEmissiveVertexMat = null) {
  if (!baseVertexMat) return null;
  group.updateMatrixWorld(true);
  const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const bins = new Map();
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const seen = new Set();

  for (const root of roots) {
    root.traverse((o) => {
      if (seen.has(o)) return;
      seen.add(o);
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) return;
      if (o.children.length || !isFixedPart(o, group, pinned)) return;
      if (!isEmissiveVertexColorCandidate(o, excludedMaterials)) return;
      m.multiplyMatrices(toGroup, o.matrixWorld);
      pos.setFromMatrixPosition(m);
      const q = (pos.x >= 0 ? 1 : 0) + (pos.z >= 0 ? 2 : 0);
      const layout = attributeLayout(o.geometry);
      const key = `${q}|${o.layers.mask}|${o.renderOrder}|${o.geometry.index ? 'i' : 'n'}|${layout}`;
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(o);
    });
  }

  if (!bins.size) return null;
  const emissiveVertexMat = sharedEmissiveVertexMat ?? createEmissiveVertexMaterial(baseVertexMat);

  for (const list of bins.values()) {
    if (list.length < 1) continue;
    const baked = list.map((o) => {
      m.multiplyMatrices(toGroup, o.matrixWorld);
      const g = o.geometry.clone().applyMatrix4(m);
      const count = g.attributes.position.count;
      const c = o.material.color;
      const e = o.material.emissive;
      const ei = o.material.emissiveIntensity ?? 1;
      const er = e.r * ei, eg = e.g * ei, eb = e.b * ei;
      const colors = new Float32Array(count * 3);
      const emissives = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const j = i * 3;
        colors[j] = c.r;
        colors[j + 1] = c.g;
        colors[j + 2] = c.b;
        emissives[j] = er;
        emissives[j + 1] = eg;
        emissives[j + 2] = eb;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      g.setAttribute('aEmissive', new THREE.BufferAttribute(emissives, 3));
      return g;
    });
    const merged = mergeGeometries(baked);
    for (const g of baked) g.dispose();
    if (!merged) continue;
    removeParts(group, list, keepGeometries);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, emissiveVertexMat);
    mesh.layers.mask = list[0].layers.mask;
    mesh.renderOrder = list[0].renderOrder;
    group.add(mesh);
  }
  return emissiveVertexMat;
}

// Collapses static ink and static meshes across landmarks into merged draw
// calls. `parts` holds [root, movingParts] pairs; anything the API hands out
// or animates is kept unmerged.
function mergeLandmarks(parts, api, { group = null, mats = null, animatedMaterials = null, movingRoots = null, pendingInk = null, vertexEmissiveMat = null } = {}) {
  const referenced = referencedObjects(api);
  const excludedMaterials = new Set(referencedMaterials(api));
  if (animatedMaterials) {
    for (const mat of animatedMaterials) if (mat) excludedMaterials.add(mat);
  }
  const baseMats = new Set();
  if (mats) {
    for (const v of Object.values(mats)) {
      if (Array.isArray(v)) {
        for (const sub of v) if (sub?.isMaterial) baseMats.add(sub);
      } else if (v?.isMaterial) {
        baseMats.add(v);
      }
    }
  }
  const registry = createMaterialRegistry(mats ? Object.values(mats) : [], { exclude: excludedMaterials });

  // Deduplicate static materials across the whole outside group before merging.
  if (group) deduplicateStaticMaterials(group, registry, excludedMaterials, baseMats);

  // Partition moving roots vs stationary landmark roots up front.
  const stationaryRoots = [];
  const allMoving = new Set();
  for (const [root, moving] of parts) {
    for (const mv of moving) allMoving.add(mv);
    if (!movingRoots?.has(root)) stationaryRoots.push(root);
  }
  const inkPinned = new Set(allMoving);
  if (movingRoots) for (const mr of movingRoots) inkPinned.add(mr);

  // Prepare deferred landmark ink tasks before mesh merging removes static meshes
  // and disposes their geometries: bake fixed stationary parts into group space
  // by spatial quadrant (matching mergeStaticInk), bake moving-root parts into
  // their local root, keep pinned/moving parts targeting their own Object3D, and
  // retain all pending ink geometries until we know which ones are discarded.
  let keepGeometries = null;
  if (pendingInk?.length) {
    keepGeometries = new Set();
    if (group) group.updateMatrixWorld(true);
    const toGroup = group ? new THREE.Matrix4().copy(group.matrixWorld).invert() : null;
    const pos = new THREE.Vector3();
    const rootInfo = new Map();
    for (const [root, moving] of parts) {
      root.updateMatrixWorld(true);
      rootInfo.set(root, {
        movingSet: new Set(moving),
        toRoot: new THREE.Matrix4().copy(root.matrixWorld).invert(),
        isMoving: Boolean(movingRoots?.has(root)),
      });
    }
    for (const task of pendingInk) {
      keepGeometries.add(task.geo);
      let ownerRoot = null;
      for (let p = task.target; p; p = p.parent) {
        if (rootInfo.has(p)) { ownerRoot = p; break; }
      }
      if (ownerRoot) {
        const { movingSet, toRoot, isMoving } = rootInfo.get(ownerRoot);
        const fixed = (group && !isMoving)
          ? isFixedPart(task.target, group, inkPinned)
          : isFixedPart(task.target, ownerRoot, movingSet);
        if (fixed) {
          if (!excludedMaterials.has(task.inkMaterial)) {
            task.inkMaterial = registry.intern(task.inkMaterial, { exclude: excludedMaterials }) || task.inkMaterial;
          }
          if (group && !isMoving) {
            task.matrix = new THREE.Matrix4().multiplyMatrices(toGroup, task.target.matrixWorld);
            pos.setFromMatrixPosition(task.matrix);
            task.mergeBinKey = `${(pos.x >= 0 ? 1 : 0) + (pos.z >= 0 ? 2 : 0)}`;
            task.mergeRoot = group;
            task.target = group;
          } else {
            task.matrix = new THREE.Matrix4().multiplyMatrices(toRoot, task.target.matrixWorld);
            task.mergeBinKey = '';
            task.mergeRoot = ownerRoot;
            task.target = ownerRoot;
          }
        }
      }
    }
  }

  // Merge static ink first so detached ink children do not block parent meshes
  // via `o.children.length`. Moving roots merge ink locally; stationary roots
  // batch across `group` by spatial quadrant and canonical material signature.
  if (group) {
    for (const [root, moving] of parts) {
      if (movingRoots?.has(root)) {
        mergeStaticInk(root, new Set(moving), { registry, exclude: excludedMaterials, skipObjects: referenced });
      }
    }
    mergeStaticInk(group, inkPinned, {
      roots: stationaryRoots,
      registry,
      exclude: excludedMaterials,
      quadrant: true,
      skipObjects: referenced,
    });
  } else {
    for (const [root, moving] of parts) {
      mergeStaticInk(root, new Set(moving), { registry, exclude: excludedMaterials, skipObjects: referenced });
    }
  }

  // Merge any moving landmark roots (e.g. rotating vaneHead) locally in their own space.
  for (const [root, moving] of parts) {
    if (movingRoots?.has(root)) {
      const localPinned = new Set([...referenced, ...moving]);
      localPinned.delete(root);
      mergeStaticMeshes(root, localPinned, { registry, exclude: excludedMaterials, keepGeometries });
    }
  }

  if (group) {
    const pinned = new Set([...referenced, ...allMoving]);
    pinned.delete(group);
    for (const root of stationaryRoots) pinned.delete(root);
    if (movingRoots) for (const mr of movingRoots) pinned.add(mr);

    const skipMaterials = new Set();
    if (mats?.mesaVertex) skipMaterials.add(mats.mesaVertex);

    // 1. Bake static opaque untextured flat MeshToonMaterial meshes into 4 quadrant bins.
    mergeFlatToonByQuadrant(group, [group], pinned, excludedMaterials, mats?.mesaVertex, keepGeometries);
    // 2. Bake static opaque untextured emissive MeshToonMaterial meshes into 4 quadrant bins.
    const emissiveVertexMat = mergeEmissiveToonByQuadrant(group, [group], pinned, excludedMaterials, mats?.mesaVertex, keepGeometries, vertexEmissiveMat);
    if (emissiveVertexMat) {
      excludedMaterials.add(emissiveVertexMat);
      skipMaterials.add(emissiveVertexMat);
    }
    // 3. Merge remaining static opaque meshes by canonical material signature & quadrant.
    mergeStaticMeshes(group, pinned, { registry, exclude: excludedMaterials, quadrant: true, skipMaterials, keepGeometries });
    // 4. Re-check and dispose any orphaned static materials left after vertex-color baking.
    deduplicateStaticMaterials(group, registry, excludedMaterials, baseMats);
  } else {
    for (const [root, moving] of parts) {
      const pinned = new Set([...referenced, ...moving]);
      pinned.delete(root);
      mergeStaticMeshes(root, pinned, { registry, exclude: excludedMaterials, keepGeometries });
    }
  }

  // Only dispose geometries discarded by mesh merging, and only on the last task
  // referencing a shared geometry so live pinned/unmerged meshes keep theirs.
  if (pendingInk?.length) {
    const liveGeometries = new Set();
    const visitRoot = (root) => root.traverse((o) => { if (o.geometry) liveGeometries.add(o.geometry); });
    if (group) visitRoot(group);
    else for (const [root] of parts) visitRoot(root);
    const lastTaskForGeo = new Map();
    for (const task of pendingInk) {
      task.disposeGeo = false;
      lastTaskForGeo.set(task.geo, task);
    }
    for (const [geo, task] of lastTaskForGeo) {
      if (!liveGeometries.has(geo)) task.disposeGeo = true;
    }
  }
}

// Landmark meshes go on layer 0 so they feed the normal/depth pass that draws
// outlines. Translucent glass bulbs and rim veils stay on layer 0 so their
// outlines read at all, while tiny opaque decorative details (bounding radius
// below `minOutlineRadius`) move to layer 1 so they still render in sceneRT
// without inflating normalRT.
const _landmarkScale = new THREE.Vector3();
function setLandmarkLayers(root, { minOutlineRadius = 0.35 } = {}) {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o.userData?.keepLayer) return;
    if (o.material?.transparent || o.isInstancedMesh) {
      o.layers.set(0);
      return;
    }
    const geo = o.geometry;
    if (geo && !geo.boundingSphere) geo.computeBoundingSphere();
    const baseRadius = geo?.boundingSphere?.radius ?? 0;
    o.getWorldScale(_landmarkScale);
    const maxScale = Math.max(Math.abs(_landmarkScale.x), Math.abs(_landmarkScale.y), Math.abs(_landmarkScale.z));
    o.layers.set(baseRadius * maxScale < minOutlineRadius ? 1 : 0);
  });
}

// Folds the ink LineSegments under `roots` (or `root`) into merged LineSegments
// keyed by canonical material signature (and optional spatial quadrant), baked
// into `root` space. Ink riding a pinned (animated or toggled) part stays where
// it is so it keeps following that part.
function mergeStaticInk(root, pinned, { roots = null, registry = null, exclude = null, quadrant = false, skipObjects = null } = {}) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const inks = [];
  const seen = new Set();
  for (const r of roots ?? [root]) {
    r.traverse((o) => {
      if (seen.has(o)) return;
      seen.add(o);
      if (o.isLineSegments) inks.push(o);
    });
  }
  const bins = new Map();
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  for (const ink of inks) {
    if (skipObjects?.has(ink) || !isFixedPart(ink, root, pinned)) continue;
    m.multiplyMatrices(toRoot, ink.matrixWorld);
    let qKey = '';
    if (quadrant) {
      pos.setFromMatrixPosition(m);
      qKey = `${(pos.x >= 0 ? 1 : 0) + (pos.z >= 0 ? 2 : 0)}|`;
    }
    const isExcluded = Boolean(exclude?.has(ink.material));
    const matKey = isExcluded ? `u:${ink.material.uuid}` : (registry?.signatureOf(ink.material) || `u:${ink.material.uuid}`);
    const layout = attributeLayout(ink.geometry);
    const key = `${qKey}${matKey}|${ink.layers.mask}|${ink.renderOrder}|${ink.geometry.index ? 'i' : 'n'}|${layout}`;
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push({ ink, geometry: ink.geometry.clone().applyMatrix4(m) });
  }
  for (const list of bins.values()) {
    const merged = mergeGeometries(list.map((e) => e.geometry));
    for (const e of list) e.geometry.dispose();
    if (!merged) continue; // leave the originals in place
    const first = list[0].ink;
    const mat = exclude?.has(first.material) ? first.material : (registry?.intern(first.material, { exclude }) || first.material);
    removeParts(root, list.map((e) => e.ink));
    merged.computeBoundingSphere();
    const lines = new THREE.LineSegments(merged, mat);
    lines.layers.set(1); // ink never feeds the normal/depth pass
    lines.renderOrder = first.renderOrder;
    root.add(lines);
  }
}

// Surface landmark pulses. Every ring and beam rides layer 1, the same additive
// pass as the sky rig — layer 0 is the toon terrain, and a plain additive ring
// there would look like a flat decal. Each landmark keeps its own hue so no two
// signals read alike; the hues and sizes live at each landmark's call site.

// A one-shot shimmer ring on the ground at (x, y + lift, z), fired by pulse():
// it grows to (1 + grow) times its size over dur seconds while fading out from
// opacity. Derived landmarks get only this — they are logged, never armed.
function addRingPulse(group, x, y, z, { color, inner, outer, segs, lift, dur, grow, opacity, renderOrder }) {
  const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const ring = new THREE.Mesh(new THREE.RingGeometry(inner, outer, segs), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, y + lift, z);
  ring.visible = false;
  ring.userData.maxScale = 1 + grow;
  if (renderOrder !== undefined) ring.renderOrder = renderOrder;
  ring.layers.set(1);
  group.add(ring);
  let t = 1;
  return {
    ring,
    pulse() { t = 0; ring.visible = true; },
    reset() {
      t = 1;
      ring.visible = false;
      ring.scale.setScalar(1);
      ringMat.opacity = 0;
    },
    update(dt) {
      if (t < 1) {
        t += dt / dur;
        const u = Math.min(1, t);
        ring.scale.setScalar(1 + u * grow);
        ringMat.opacity = (1 - u) * opacity;
        if (u >= 1) { t = 1; ring.visible = false; ring.scale.setScalar(1); ringMat.opacity = 0; }
      }
    },
  };
}

// A horizontal veil with its own material so each landmark can breathe.
function addRimVeil(parent, { light, color, opacity, radius, tube, segments, y }) {
  const mat = light.clone();
  mat.transparent = true;
  mat.opacity = opacity;
  if (color !== undefined) mat.color.setHex(color);
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 6, segments), mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = y;
  parent.add(mesh);
  return { mesh, mat };
}

// Shared layer-1 additive billboard shader material for landmark halos,
// one-shot mote bursts, and Starwell stars. Supports per-instance position,
// 2D scale, RGB color, opacity, and 2D screen-space rotation in one draw call,
// while preserving SpriteMaterial's default scene fog, tone mapping, and color
// space output.
function createBillboardMaterial(map = moteTexture()) {
  const uniforms = THREE.UniformsUtils.clone(THREE.UniformsLib.fog);
  uniforms.uMap = { value: map };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      attribute vec3 aOffset;
      attribute vec2 aScale;
      attribute vec3 aColor;
      attribute float aOpacity;
      attribute float aRotation;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vOpacity;
      void main() {
        vUv = uv;
        vColor = aColor;
        vOpacity = aOpacity;
        vec4 mvPosition = modelViewMatrix * vec4(aOffset, 1.0);
        vec2 scale;
        scale.x = length(vec3(modelMatrix[0].x, modelMatrix[0].y, modelMatrix[0].z)) * aScale.x;
        scale.y = length(vec3(modelMatrix[1].x, modelMatrix[1].y, modelMatrix[1].z)) * aScale.y;
        float c = cos(aRotation);
        float s = sin(aRotation);
        vec2 rotated = vec2(
          c * position.x - s * position.y,
          s * position.x + c * position.y
        );
        mvPosition.xy += rotated * scale;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vOpacity;
      void main() {
        if (vOpacity <= 0.0001) discard;
        vec4 tex = texture2D(uMap, vUv);
        gl_FragColor = vec4(vColor * tex.rgb, tex.a * vOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  mat.customProgramCacheKey = () => 'outside-billboard-batch';
  return mat;
}

const _billboardColor = new THREE.Color();
const _billboardQuadPos = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0]);
const _billboardQuadUv = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
const _billboardQuadIdx = new Uint16Array([0, 1, 2, 2, 1, 3]);

function createBillboardBatch(capacity, material, boundingSphere) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(_billboardQuadPos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(_billboardQuadUv, 2));
  geo.setIndex(new THREE.BufferAttribute(_billboardQuadIdx, 1));
  const offsets = new Float32Array(capacity * 3);
  const scales = new Float32Array(capacity * 2);
  const colors = new Float32Array(capacity * 3);
  const opacities = new Float32Array(capacity);
  const rotations = new Float32Array(capacity);
  const offsetAttr = new THREE.InstancedBufferAttribute(offsets, 3);
  const scaleAttr = new THREE.InstancedBufferAttribute(scales, 2);
  const colorAttr = new THREE.InstancedBufferAttribute(colors, 3);
  const opacityAttr = new THREE.InstancedBufferAttribute(opacities, 1);
  const rotationAttr = new THREE.InstancedBufferAttribute(rotations, 1);
  offsetAttr.setUsage(THREE.DynamicDrawUsage);
  scaleAttr.setUsage(THREE.DynamicDrawUsage);
  opacityAttr.setUsage(THREE.DynamicDrawUsage);
  rotationAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aOffset', offsetAttr);
  geo.setAttribute('aScale', scaleAttr);
  geo.setAttribute('aColor', colorAttr);
  geo.setAttribute('aOpacity', opacityAttr);
  geo.setAttribute('aRotation', rotationAttr);
  geo.instanceCount = capacity;
  geo.boundingSphere = boundingSphere.clone();
  geo.boundingBox = boundingSphere.getBoundingBox(new THREE.Box3());
  const mesh = new THREE.Mesh(geo, material);
  mesh.layers.set(1);
  mesh.userData.keepLayer = true;
  mesh.userData.isBillboardBatch = true;
  return {
    mesh,
    geo,
    offsetAttr,
    scaleAttr,
    colorAttr,
    opacityAttr,
    rotationAttr,
    setOffset(i, x, y, z) {
      offsets[i * 3] = x;
      offsets[i * 3 + 1] = y;
      offsets[i * 3 + 2] = z;
    },
    setScale(i, sx, sy = sx) {
      scales[i * 2] = sx;
      scales[i * 2 + 1] = sy;
    },
    setColorHex(i, hex) {
      _billboardColor.setHex(hex);
      colors[i * 3] = _billboardColor.r;
      colors[i * 3 + 1] = _billboardColor.g;
      colors[i * 3 + 2] = _billboardColor.b;
    },
    setOpacity(i, op) {
      opacities[i] = op;
    },
    setRotation(i, rot) {
      rotations[i] = rot;
    },
  };
}

// Packs all stationary landmark halos into one layer-1 additive billboard batch
// on outside.group while preserving lightweight parented proxy handles.
function createHaloBatch(group, material, capacity = 16) {
  const batch = createBillboardBatch(capacity, material, new THREE.Sphere(new THREE.Vector3(), 1));
  batch.geo.instanceCount = 0;
  group.add(batch.mesh);
  let count = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let maxSize = 0;
  return {
    mesh: batch.mesh,
    add(parent, { color, opacity, x = 0, y, size }) {
      const idx = count++;
      const wx = parent.position.x + x;
      const wy = parent.position.y + y;
      const wz = parent.position.z;
      minX = Math.min(minX, wx); minY = Math.min(minY, wy); minZ = Math.min(minZ, wz);
      maxX = Math.max(maxX, wx); maxY = Math.max(maxY, wy); maxZ = Math.max(maxZ, wz);
      maxSize = Math.max(maxSize, size);
      batch.setOffset(idx, wx, wy, wz);
      batch.setScale(idx, size, size);
      batch.setColorHex(idx, color);
      batch.setOpacity(idx, opacity);
      batch.setRotation(idx, 0);
      batch.offsetAttr.needsUpdate = true;
      batch.scaleAttr.needsUpdate = true;
      batch.colorAttr.needsUpdate = true;
      batch.opacityAttr.needsUpdate = true;
      batch.rotationAttr.needsUpdate = true;
      batch.geo.instanceCount = count;

      const sprite = new THREE.Object3D();
      sprite.position.set(x, y, 0);
      sprite.scale.set(size, size, 1);
      const origSet = sprite.scale.set.bind(sprite.scale);
      sprite.scale.set = (sx, sy, sz) => {
        const res = origSet(sx, sy, sz);
        batch.setScale(idx, sx, sy);
        batch.scaleAttr.needsUpdate = true;
        return res;
      };
      const origSetScalar = sprite.scale.setScalar.bind(sprite.scale);
      sprite.scale.setScalar = (s) => {
        const res = origSetScalar(s);
        batch.setScale(idx, s, s);
        batch.scaleAttr.needsUpdate = true;
        return res;
      };
      parent.add(sprite);

      let curOpacity = opacity;
      const mat = {
        get opacity() { return curOpacity; },
        set opacity(v) {
          curOpacity = v;
          batch.setOpacity(idx, v);
          batch.opacityAttr.needsUpdate = true;
        },
      };
      return { sprite, mat };
    },
    finalize() {
      if (count === 0) return;
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const radius = Math.hypot(maxX - cx, maxY - cy, maxZ - cz) + maxSize * 2 + 4;
      batch.geo.boundingSphere.set(new THREE.Vector3(cx, cy, cz), radius);
      batch.geo.boundingBox = batch.geo.boundingSphere.getBoundingBox(new THREE.Box3());
    },
  };
}

// Reuses a single batched billboard pool for a one-shot burst. Age drives the
// trajectory and fade; the landmark's clock supplies the flicker phase.
function createMoteBurst(parent, { material, map = moteTexture(), color, count, x = 0, y, fall, size, grow, opacity, flicker, motion }) {
  const {
    seedStep, duration, durationStep, spread, sway, rise, riseStep, spin, spinStep,
    xSwayRate = 1.9, zSpreadRate = 1.37, zSwayRate = 0.77,
  } = motion;
  const maxDur = duration + 3 * durationStep;
  const maxTravel = maxDur * (spread + sway + rise + 2 * riseStep) + size + grow + 1;
  const batch = createBillboardBatch(
    count,
    material ?? createBillboardMaterial(map),
    new THREE.Sphere(new THREE.Vector3(x, y + (rise + riseStep) * maxDur * 0.5, 0), maxTravel),
  );
  batch.mesh.visible = false;
  parent.add(batch.mesh);
  const motes = [];
  for (let i = 0; i < count; i++) {
    const seed = i * seedStep;
    const mote = {
      visible: false,
      position: new THREE.Vector3(x, y, 0),
      scale: new THREE.Vector3(size, size, 1),
      material: { opacity: 0, rotation: 0 },
      userData: {
        age: 99,
        dur: duration + (i % 4) * durationStep,
        vel: new THREE.Vector3(
          Math.cos(seed) * spread + Math.sin(seed * xSwayRate) * sway,
          rise + (i % 3) * riseStep,
          Math.sin(seed * zSpreadRate) * spread + Math.cos(seed * zSwayRate) * sway,
        ),
        spin: (i % 2 === 0 ? 1 : -1) * (spin + (i % 3) * spinStep),
      },
    };
    batch.setOffset(i, x, y, 0);
    batch.setScale(i, size, size);
    batch.setColorHex(i, color);
    batch.setOpacity(i, 0);
    batch.setRotation(i, 0);
    motes.push(mote);
  }
  batch.offsetAttr.needsUpdate = true;
  batch.scaleAttr.needsUpdate = true;
  batch.colorAttr.needsUpdate = true;
  batch.opacityAttr.needsUpdate = true;
  batch.rotationAttr.needsUpdate = true;
  return {
    motes,
    mesh: batch.mesh,
    pulse() {
      batch.mesh.visible = true;
      for (let i = 0; i < motes.length; i++) {
        const mote = motes[i];
        const u = mote.userData;
        u.age = 0;
        mote.visible = true;
        mote.position.set(x, y, 0);
        mote.scale.set(size, size, 1);
        const rot = Math.atan2(u.vel.z, u.vel.x);
        mote.material.rotation = rot;
        mote.material.opacity = opacity;
        batch.setOffset(i, x, y, 0);
        batch.setScale(i, size, size);
        batch.setOpacity(i, opacity);
        batch.setRotation(i, rot);
      }
      batch.offsetAttr.needsUpdate = true;
      batch.scaleAttr.needsUpdate = true;
      batch.opacityAttr.needsUpdate = true;
      batch.rotationAttr.needsUpdate = true;
    },
    update(dt, time) {
      if (!batch.mesh.visible) return;
      let anyVisible = false;
      for (let i = 0; i < motes.length; i++) {
        const mote = motes[i];
        const u = mote.userData;
        if (u.age >= u.dur) {
          if (mote.visible) {
            mote.visible = false;
            mote.material.opacity = 0;
            batch.setOpacity(i, 0);
          }
          continue;
        }
        u.age += dt;
        const t = Math.min(1, u.age / u.dur);
        const mx = x + u.vel.x * u.age;
        const my = y + u.vel.y * u.age - fall * u.age * u.age;
        const mz = u.vel.z * u.age;
        mote.position.set(mx, my, mz);
        const scale = size + t * grow;
        mote.scale.set(scale, scale, 1);
        const op = (1 - t) * opacity * (0.5 + 0.5 * Math.sin(time * flicker + u.spin));
        const rot = Math.atan2(u.vel.z, u.vel.x) + t * u.spin;
        mote.material.opacity = op;
        mote.material.rotation = rot;
        batch.setOffset(i, mx, my, mz);
        batch.setScale(i, scale, scale);
        batch.setRotation(i, rot);
        if (t >= 1) {
          mote.visible = false;
          mote.material.opacity = 0;
          batch.setOpacity(i, 0);
        } else {
          batch.setOpacity(i, op);
          anyVisible = true;
        }
      }
      batch.offsetAttr.needsUpdate = true;
      batch.scaleAttr.needsUpdate = true;
      batch.opacityAttr.needsUpdate = true;
      batch.rotationAttr.needsUpdate = true;
      if (!anyVisible) batch.mesh.visible = false;
    },
    reset() {
      batch.mesh.visible = false;
      for (let i = 0; i < motes.length; i++) {
        const mote = motes[i];
        mote.userData.age = 99;
        mote.visible = false;
        mote.material.opacity = 0;
        batch.setOpacity(i, 0);
      }
      batch.opacityAttr.needsUpdate = true;
    },
  };
}

// A held signal: a slow additive pillar (an open cylinder centred lift above
// y) that eases in over fade seconds once hold(true) is called and stays lit,
// breathing (base + flicker) and swaying, until hold(false) or reset(). The
// hold is the world's persistent state — it is not derived from the ring or
// the audio — so a fresh expedition's reset() drops it back to dark.
function addHeldBeam(group, x, y, z, { color, top, bottom, height, radial, lift, fade, base, flicker, flickerHz, sway, swayHz }) {
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, height, radial, 1, true), beamMat);
  beam.position.set(x, y + lift, z);
  beam.visible = false;
  beam.userData.maxSway = sway;
  beam.layers.set(1);
  group.add(beam);
  let hold = 0;
  let held = false;
  let phase = 0;
  return {
    beam,
    hold(on) { held = Boolean(on); },
    isHeld() { return held; },
    reset() {
      held = false;
      hold = 0;
      beam.visible = false;
      beamMat.opacity = 0;
      beam.scale.set(1, 1, 1);
    },
    update(dt) {
      phase += dt;
      const target = held ? 1 : 0;
      hold = hold < target ? Math.min(target, hold + dt / fade) : Math.max(target, hold - dt / fade);
      beam.visible = hold > 0.01;
      beamMat.opacity = hold * (base + flicker * Math.sin(phase * flickerHz));
      beam.scale.x = beam.scale.z = 1 + hold * sway * Math.sin(phase * swayHz);
    },
  };
}

// An armed landmark's pulse: the one-shot ring on activation plus the held
// beam that keeps the signal lit until a fresh expedition disarms it.
function addHeldBeamPulse(group, x, y, z, { ring: ringOpts, beam: beamOpts }) {
  const ring = addRingPulse(group, x, y, z, ringOpts);
  const beam = addHeldBeam(group, x, y, z, beamOpts);
  return {
    ring: ring.ring,
    beam: beam.beam,
    pulse: ring.pulse,
    hold: beam.hold,
    isHeld: beam.isHeld,
    reset() { beam.reset(); ring.reset(); },
    update(dt) { ring.update(dt); beam.update(dt); },
  };
}

// Expanding "chord pulse" at the spire base, fired on resonance. Three rings
// in the chorus's three voices (lilac, mint, gold) rise and fade one beat
// apart. Its held beam is a quieter, cooler counterpart to the beacon's gold
// pillar, so the two landmarks read as different kinds of signal.
function addChoirPulse(group, x, y, z) {
  const rings = [];
  const colors = [0xd4a6ff, 0x7fe3c8, 0xf5d27a];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: colors[i], transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const geo = new THREE.RingGeometry(2.0 + i * 1.3, 2.9 + i * 1.3, 44);
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y + 0.14 + i * 0.035, z);
    m.visible = false;
    m.userData.maxScale = 1 + 4.6;
    m.layers.set(1);
    group.add(m);
    rings.push({ mesh: m, mat });
  }
  const held = addHeldBeam(group, x, y, z, { color: 0x8ef4ff, top: 0.55, bottom: 1.25, height: 44, radial: 12, lift: 23.5, fade: 1.8, base: 0.18, flicker: 0.06, flickerHz: 1.9, sway: 0.15, swayHz: 1.55 });
  let t = 1;
  const dur = 2.2;
  return {
    rings,
    beam: held.beam,
    pulse() { t = 0; rings.forEach((r) => { r.mesh.visible = true; }); },
    hold: held.hold,
    isHeld: held.isHeld,
    reset() {
      held.reset();
      t = 1;
      rings.forEach((r) => { r.mesh.visible = false; r.mesh.scale.setScalar(1); r.mat.opacity = 0; });
    },
    update(dt) {
      if (t < 1) {
        t += dt / dur;
        const u = Math.min(1, t);
        for (let i = 0; i < rings.length; i++) {
          const nu = clamp(u * 1.35 - i * 0.16, 0, 1);
          rings[i].mesh.scale.setScalar(1 + nu * 4.6);
          rings[i].mat.opacity = (1 - nu) * 0.5 * (nu > 0 ? 1 : 0);
          if (u >= 1 || nu >= 1) rings[i].mesh.visible = false;
        }
        if (u >= 1) { t = 1; rings.forEach((r) => { r.mesh.visible = false; r.mesh.scale.setScalar(1); r.mat.opacity = 0; }); }
      }
      held.update(dt);
    },
  };
}

const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The Hollow Spire: a broken survey tower on the far western rim —
// a derelict ruin distinct from the Engineered Signal Ridge and the Choir Spire,
// not a stored hold by default: dark all day, awakened once by the surveyor,
// then it holds its signal until a fresh expedition disarms it.
const HOLLOW = { x: -178, z: -128, r: 3.4 };
// The Driftstones: a ring of nine standing basalt stones on the western plains,
// a wind-worn circle between the Stillwater Lagoon and the Hollow Spire — not a
// stored hold: the stones read the drift (derived from the air) and are only
// rung by the player, never armed, never reset. Declared at module scope so the
// placement loops in buildOutside share one source of truth for it.
const DRIFT = { x: -140, z: -84, r: 7.4 };
// The Dusk Gate: a standing-stone gate on the far western plains — a single
// lintel spanning two pillars, a waymark for the last leg of the western
// approach, not a stored hold: the stones read the dusk (derived from the
// air) and are only opened by the player, never armed, never reset. Declared
// at module scope so the placement loops in buildOutside share one source of
// truth for it.
const GATE = { x: -186, z: -64, r: 3.4 };
// The Wayside Shelter: a lean-to roadside rest on the eastern shoulder of the
// road between the Signal Ridge beacon and the Choir Spire — a canvas roof on
// timber posts over a stone basin, a stack of surveyor's crates and a warm
// lantern, a derived, never-armed landmark: the lantern breathes warm as the
// player nears and the rest logs itself once, never stored, never reset.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const SHELTER = { x: 62.0, z: -141.0, r: 2.6 };
// The Dry Well: a stone-lined surveyor's well in the lee of Mining Camp 04 —
// a small dais, an open-mouth stone shaft with a rope and a bucket hung over
// it, a leaning timber post with a pulley beam, a derived, never-armed
// landmark: the well breathes cold as the player nears and the survey logs
// the look once, never stored, never reset. Declared at module scope so the
// placement loops in buildOutside share one source of truth for it.
const WELL = { x: 158.0, z: -313.0, r: 2.4 };
// The Pale Crag: a leaning pale slab of rock on the eastern shoulder of the
// road between the Choir Spire and Mining Camp 04, reading the dust wind. A
// derived, never-armed landmark — a soft rose shimmer as the player nears and
// a thin quartz vein that catches the light, never stored, never reset.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const CRAG = { x: 132.0, z: -198.0, r: 2.6 };
// The Amber Cairn: a leaning stack of flat basalt slabs on the eastern shoulder
// of the road between the Pale Crag and Mining Camp 04, a small observatory
// marker with a thin amber-glass seam climbing its spine. A derived, never-armed
// landmark — the seam breathes with proximity and the survey logs the read once,
// never stored, never reset. Declared at module scope so the placement loops in
// buildOutside share one source of truth for it.
const CAIRN = { x: 150.0, z: -240.0, r: 2.4 };
// The Sundial: the third instrument on the Signal Ridge — a slim sundial on the
// roadside ridge between the Meridian Lens and the Windvane, a flared dial face
// carrying a gnomon that tracks the sun live. A derived, never-armed landmark —
// the instrument breathes warm as the player nears and the survey logs the sun
// once, never stored, never reset. Declared at module scope so the placement
// loops in buildOutside share one source of truth for it.
const DIAL = { x: 44.0, z: -114.0, r: 2.4 };
// The Gale Horn: a weather-worn standing horn on the far western plains,
// between the Driftstones and the Hollow Spire — the one landmark that blows
// the wind itself. A derived, never-armed landmark: the lip breathes with
// proximity and the survey logs the ring once, never stored, never reset.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const HORN = { x: -166.0, z: -104.0, r: 2.6 };
// The Windharp: a stand of tuned reeds on the far northwest rim of the plains,
// set apart from the horn (which blows the gale), the driftstones and the
// hollow spire (which holds the ruin), the gate (which waymarks the way) and
// the lagoon (which holds water) — the one landmark the wind itself plays. A
// leaning basalt lyre carrying six slim emissive reeds that bow and sing back
// as the drift sweeps over the rim. A derived, never-armed landmark: the
// reeds breathe with proximity, bow with the gale and the survey logs the
// play once, never stored, never reset. Declared at module scope so the
// placement loops in buildOutside share one source of truth for it.
const HARP = { x: -196.0, z: -30.0, r: 2.8 };
// The Dust Bell: a deflation basin on the open western plains, set apart from
// the lagoon (which holds water), the driftstones (a ring of stones reading
// the circle), the gate (a standing-stone waymark), the horn (blows the gale),
// the harp (the reeds the gale plays) and the hollow spire (the broken tower) —
// a flat sunken bowl of dark fine sand ringed by small stones, with a single
// flat-topped tap stone at its centre. It is the one landmark the wind
// gathers: a tap of the bore exhales the fine dust back out across the plains.
// A derived, never-armed landmark: the rim breathes with proximity, the motes
// ride the exhale and the survey logs the tap once, never stored, never reset.
const BELL = { x: -56.0, z: -90.0, r: 4.6 };
// The Hearth: a fire ring on the open western plains, set apart from the dust
// bell (a bowl of fine dust that exhales), the driftstones (a circle of
// stones reading the drift), the lagoon (a still pool), the cavity (a deep
// crater that hums) and the spire (a twin-axis crystal formation) — a cold
// campfire the surveyor lights with a stoke, the frontier's own warmth. An
// unlit ring of basalt stones around a dark ember bed; nothing in the world
// burns, so a stoke lights the fire back up and the motes rise off it. A
// derived, never-armed landmark: the ember bed breathes with proximity, the
// flame flickers on the frame clock and the survey logs the stoke once, never
// stored, never reset by the player. Declared at module scope so the
// placement loops in buildOutside share one source of truth for it.
const HEARTH = { x: -110.0, z: -150.0, r: 2.6 };
// The Sunstalk: a living bloom on the open western plains, set apart from the
// hearth (the fire ring), the dust bell (the deflation basin), the driftstones
// (the circle of stones), the lagoon (the still pool) and the spire (the ruin) —
// a tall slender stalk with a seven-petal bloom that leans with the wind and
// answers to the surveyor's pinch. It is the one landmark the frontier never
// had: nothing alive. A derived, never-armed landmark: the bloom opens with
// proximity, the pollen rises on a pinch and the survey logs the pinch once,
// never stored, never reset by the player. Declared at module scope so the
// placement loops in buildOutside share one source of truth for it.
const SUNSTALK = { x: -44.0, z: -162.0, r: 2.6 };

// The Survey Kite — a tall wind-kite standing on a slim lattice mast on the
// open western plains, between the Dust Bell and the Hearth. A wide stream-
// lined delta canopy on a mast with a five-link fluttering streamer tail,
// the one landmark the frontier never had: a flying thing, an instrument
// that reads the wind itself. It is derived, never armed: the canopy streams
// with the wind on its own clock, the hoist only fires once and the survey
// logs it once, nothing is stored, never reset by the player. Declared at
// module scope so the placement loops in buildOutside share one source of
// truth for it.
const KITE = { x: -84.0, z: -118.0, r: 2.4 };

// The Starwell: a shallow stone basin on the open western plains, set apart
// from the Dry Well (a cold, dry water source), the Stillwater Lagoon (a
// still pool) and the Piezo Cavity (a deep crater that hums) — the one
// landmark the frontier never had: a well that holds the night sky, a glassy
// pool of frozen dusk ringed with seven quartz prisms and a dais that
// breathes as you near. Derived, never armed: the survey logs the look once,
// the sky pool shimmers, nothing is stored, never reset by the player.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const STARWELL = { x: -130.0, z: -180.0, r: 2.4 };

// The Hourglass: a tall glass instrument on the open western plains, set apart
// from the Sundial (the dial face on the Signal Ridge — the sun's bearing),
// the beacon (the signal spire), the driftstones (a circle reading the dust
// drift) and the Dry Well (a shaft to a dry source) — the one landmark on
// the plains that measures the passing of the hours. A flared double-bulb
// glass column on a dark basalt dais, a dark bronze cap and base, a thin
// amber stream of sand between the two chambers and a soft amber halo,
// the frontier's own measure of the day. A derived, never-armed landmark:
// the sand brightens with the proximity shimmer, a tick rolls across the
// stream on the frame clock and the survey logs the read once, never reset.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const HOURGLASS = { x: -24.0, z: -150.0, r: 2.6 };

// The Sage Tree: a lone tall tree on the open western plains, the one full
// living thing in the world — set apart from the Sunstalk (a small low bloom),
// the crystal fields (rooted stone) and the beacon (an engineered spire). A
// thick dark trunk leaning gently, a crown of seven deep-sage foliage blobs,
// a soft mint halo and a faint mint rim veil, all derived and never stored.
// The whole crown breathes with the proximity shimmer and sways on its own
// clock, so the tree reads as a place alive, never a static prop. A derived,
// never-armed landmark: the survey logs the stir once, never reset by the
// player. Declared at module scope so the placement loops in buildOutside
// share one source of truth for it.
const SAGE_TREE = { x: -16.0, z: -196.0, r: 3.2 };

// The Glowcap Ring: a ring of pale-teal bioluminescent caps around a dark
// stump on the open western plains — the one landmark the frontier carries a
// night-light. Set apart from the Sunstalk (a small low bloom), the Sage Tree
// (a living crown), the hearth (a warm fire ring) and the Starwell (a basin
// holding the sky): the one landmark that answers with a light of its own. A
// dark stump carrying a collar of eight slim glowcap stems, the pale-teal
// caps breathing with proximity, a soft teal halo and a faint teal rim veil,
// all derived and never stored. A derived, never-armed landmark: the survey
// logs the wake once, never reset by the player. Declared at module scope so
// the placement loops in buildOutside share one source of truth for it.
const GLOWCAP = { x: -64.0, z: -208.0, r: 2.6 };
// The Moth Roost: a dark cedar post on the open western plains, ringed by a
// low dais, carrying a flat-topped head with a faint warm halo, eight
// bioluminescent moths drifting in slow independent orbits around the head.
// Set apart from the Sunstalk (a small low bloom), the Sage Tree (a standing
// crown), the Glowcap Ring (a night-light on stems) and the Survey Kite (an
// engineered flying thing): the one landmark that is alive in the air. A
// derived, never-armed landmark: the moths breathe with the proximity
// shimmer, the wake fires once and the survey logs it once, never stored.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const MOTH_ROOST = { x: -160.0, z: -150.0, r: 2.6 };
// The Compass: a slim brass instrument on the far western rim, out past the
// Hollow Spire — the far west's own way home. A granite post carrying a brass
// dial face and a needle that always chases the bearing from the player back
// to the Outpost: the one landmark whose whole point is direction, not a
// sound or a light. Set apart from the Hollow Spire (a derelict signal
// tower), the Driftstones (a ring of nine stones) and the Dusk Gate (a
// standing-stone passage): a compass, not a waymark. A derived, never-armed
// landmark: the needle sways with the player's position, the read fires
// once and the survey logs it once, never stored. Declared at module scope
// so the placement loops in buildOutside share one source of truth for it.
const COMPASS = { x: -202.0, z: -178.0, r: 2.6 };
// The Orrery: a small mechanical planetarium on the open western plains,
// out past the survey kite — the frontier's own small sky. A slim granite
// pillar carrying a brass head, a faint warm sun bead at its heart and three
// toon-shaded planets on slim arms that sweep around it, each planet at its
// own speed and phase. Set apart from the Compass (a needle that points), the
// Hourglass (a clock), the Starwell (a pool that holds the sky) and the
// Sage Tree (a crown that holds shade): the one landmark that keeps its own
// little world in the air. A derived, never-armed landmark: the arms orbit on
// their own clock, the read fires once and the survey logs it once, never
// stored. Declared at module scope so the placement loops in buildOutside
// share one source of truth for it.
const ORRERY = { x: -95.0, z: -100.0, r: 2.6 };
// The Lantern Post: a tall night lamp on the open western plains, out past
// the Hollow Spire and the Compass — the one landmark that holds a light up
// in the air. A slender granite post carrying a brass lantern cage and a warm
// lamp that always burns, flickering on its own clock: set apart from the
// Wayside Shelter (a lean-to with a small lantern at its foot), the Hearth
// (a fire ring on the ground) and the Glowcap Ring (a wide ring of low caps):
// the one landmark that keeps the frontier's own lamp lit for the night.
// A derived, never-armed landmark: the lamp breathes with proximity, the
// read fires once and the survey logs it once, never stored. Declared at
// module scope so the placement loops in buildOutside share one source of
// truth for it.
const LANTERN_POST = { x: -214.0, z: -108.0, r: 2.6 };
// The Chime Tree: a wind-worn hardwood tree on the far open western plains,
// out past the Glowcap Ring and the Sage Tree — the frontier's own music. A
// slim leaning trunk carrying a flat-topped bough under which seven quartz
// chimes hang, swinging with the gale like the one landmark whose whole point
// is sound. Set apart from the Sage Tree (a crown of living leaves), the Moth
// Roost (living wings), the Windharp (reeds the wind plays) and the Glowcap
// Ring (a night-light): the one landmark the plains chime for. A derived,
// never-armed landmark: the chimes swing on their own clock, the read fires
// once and the survey logs it once, never stored, never reset by the player.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const CHIME_TREE = { x: -108.0, z: -235.0, r: 2.6 };
// The Fossil Ribcage: a half-buried arch of ancient ribs on the far western rim,
// out past the Lantern Post and the Compass — the frontier's own deep time. A
// slim arched spine riding a low dais, with seven pale bone ribs at its own
// stations, each rising off the dais and over the spine like the cross-section
// of an old animal. Set apart from the Pale Crag (a leaning slab of rock), the
// Driftstones (a ring of standing stones) and the Hollow Spire (a broken tower):
// the one landmark the frontier keeps its own ancient geometry. A derived,
// never-armed landmark: the ribs breathe with proximity, the read sweeps a
// warm light down the spine, the survey logs it once, never stored.
// Declared at module scope so the placement loops in buildOutside share one
// source of truth for it.
const RIBCAGE = { x: -245.0, z: -152.0, r: 3.4 };
// The five earliest roadside landmarks: the Signal Ridge beacon, the Choir
// Spire, the resonant cavity, the Meridian Lens and the Windvane. `r` is each
// one's dais radius.
const BEACON = { x: 12, z: -74, r: 3.0 };
const SPIRE = { x: 92, z: -130, r: 4.0 };
const CAVITY = { x: -58, z: -105, r: 7.3 };
const LENS = { x: 30, z: -112, r: 2.7 };
const WINDVANE = { x: 52, z: -88, r: 2.6 };

// The one landmark exclusion registry: every surface landmark, with how much
// open ground each placement pass keeps around it. A new surface landmark gets
// one row here and every pass (mesas, crystals, boulders, plains sage) keeps
// clear of it.
//   mesa    — added to the mesa's own footprint radius, so the whole rock and
//             its collision blocker stay clear of the landmark and its approach
//   scatter — crystal clusters and boulders (centre to centre). The beacon's
//             is 0: a crystal and a boulder already stand within 12 m of it,
//             and the crystal indices are saved scan state, so excluding them
//             now would reshuffle every crystal in existing saves.
//   sage    — plains sage tufts (centre to centre)
export const LANDMARK_EXCLUSIONS = [
  { name: 'beacon', ...BEACON, mesa: 20, scatter: 0, sage: 12 },
  { name: 'spire', ...SPIRE, mesa: 20, scatter: 12, sage: 12 },
  { name: 'cavity', ...CAVITY, mesa: 20, scatter: 12, sage: 12 },
  { name: 'lens', ...LENS, mesa: 20, scatter: 12, sage: 12 },
  { name: 'windvane', ...WINDVANE, mesa: 20, scatter: 12, sage: 12 },
  { name: 'lagoon', ...LAGOON, mesa: 22, scatter: 16, sage: 16 },
  { name: 'hollow', ...HOLLOW, mesa: 26, scatter: 16, sage: 14 },
  { name: 'drift', ...DRIFT, mesa: 22, scatter: 16, sage: 14 },
  { name: 'gate', ...GATE, mesa: 24, scatter: 16, sage: 14 },
  { name: 'shelter', ...SHELTER, mesa: 20, scatter: 16, sage: 14 },
  { name: 'well', ...WELL, mesa: 20, scatter: 16, sage: 16 },
  { name: 'crag', ...CRAG, mesa: 20, scatter: 18, sage: 16 },
  { name: 'cairn', ...CAIRN, mesa: 20, scatter: 18, sage: 16 },
  { name: 'dial', ...DIAL, mesa: 20, scatter: 18, sage: 16 },
  { name: 'horn', ...HORN, mesa: 20, scatter: 18, sage: 16 },
  { name: 'harp', ...HARP, mesa: 20, scatter: 18, sage: 16 },
  { name: 'bell', ...BELL, mesa: 22, scatter: 19, sage: 17 },
  { name: 'hearth', ...HEARTH, mesa: 22, scatter: 19, sage: 17 },
  { name: 'sunstalk', ...SUNSTALK, mesa: 22, scatter: 19, sage: 17 },
  { name: 'kite', ...KITE, mesa: 22, scatter: 19, sage: 17 },
  { name: 'starwell', ...STARWELL, mesa: 22, scatter: 19, sage: 17 },
  { name: 'hourglass', ...HOURGLASS, mesa: 24, scatter: 19, sage: 17 },
  { name: 'sagetree', ...SAGE_TREE, mesa: 26, scatter: 21, sage: 19 },
  { name: 'glowcap', ...GLOWCAP, mesa: 26, scatter: 21, sage: 19 },
  { name: 'roost', ...MOTH_ROOST, mesa: 24, scatter: 20, sage: 18 },
  { name: 'compass', ...COMPASS, mesa: 24, scatter: 20, sage: 18 },
  { name: 'orrery', ...ORRERY, mesa: 24, scatter: 20, sage: 18 },
  { name: 'lanternpost', ...LANTERN_POST, mesa: 24, scatter: 20, sage: 18 },
  { name: 'chimetree', ...CHIME_TREE, mesa: 24, scatter: 20, sage: 18 },
  { name: 'ribcage', ...RIBCAGE, mesa: 26, scatter: 21, sage: 19 },
  ...GEAR_EXCLUSIONS, // lockers, salvage pods and Warden vaults
  ...FRONTIER_EXCLUSIONS, // prism thermal geysers and the obsidian monolith
];

// True when (x, z) is within a landmark's `kind` margin ('mesa', 'scatter' or
// 'sage') plus `extra` metres — the caller's own footprint radius.
function isNearLandmark(x, z, kind, extra = 0) {
  for (const l of LANDMARK_EXCLUSIONS) {
    if (Math.hypot(x - l.x, z - l.z) < l[kind] + extra) return true;
  }
  return false;
}

// The whole camp road is one ribbon, with a bevel down into the sand. Rows
// at a bend are shared so changes in terrain height cannot split the slabs.
function roadGeometry(path) {
  const pos = [], uv = [], indices = [];
  const profile = [[-2.5, -0.23], [-2.32, 0.115], [0, 0.13], [2.32, 0.115], [2.5, -0.23]];
  let distance = 0;
  for (let i = 1; i < path.length; i++) {
    const [x, z] = path[i - 1], [endX, endZ] = path[i];
    const dx = endX - x, dz = endZ - z, len = Math.hypot(dx, dz);
    const steps = Math.ceil(len / 1.5);
    for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
      const t = j / steps, row = pos.length / 3, last = row - profile.length;
      for (let k = 0; k < profile.length; k++) {
        const [across, lift] = profile[k];
        const u = x + dx * t - dz * across / len, v = z + dz * t + dx * across / len;
        const end = !row || (i === path.length - 1 && j === steps);
        pos.push(u, groundHeight(u, v) + (end ? Math.min(-0.09, lift) : lift), v);
        uv.push(across / 5 + 0.5, (distance + len * t) / 20);
        if (row && k) {
          const a = last + k, b = row + k;
          indices.push(a - 1, a, b, a - 1, b, b - 1);
        }
      }
    }
    distance += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function makeMesa(r, index, mat, baseColor) {
  const rb = r.range(5, 26);
  const rt = rb * r.range(0.55, 0.9);
  const h = r.range(4, 20);
  const segs = clamp(Math.round(rb * 0.7), 9, 24);
  let g = new THREE.CylinderGeometry(rt, rb, h, segs, 3, false);
  if (g.index) g = g.toNonIndexed();
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const t = (v.y + h / 2) / h;
    const ang = Math.atan2(v.z, v.x);
    const rad = Math.hypot(v.x, v.z);
    if (rad > 0.01) {
      const n = noise2(Math.cos(ang) * 2.2 + index * 17.1, Math.sin(ang) * 2.2 + t * 2.5 + index * 3.7);
      const terrace = 1 + 0.08 * Math.round(t * 3) / 3;
      const s = (1 + (n - 0.5) * 0.42) * terrace;
      v.x = Math.cos(ang) * rad * s;
      v.z = Math.sin(ang) * rad * s;
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // Bake a two-band strata into the mesh: a dark base, and a pale summit cap
  // that catches the last light. Distant rings use a second tint so the far
  // mesas read slightly lighter/cooler than the near ones.
  const base = new THREE.Color(baseColor);
  const cap = new THREE.Color(baseColor).lerp(new THREE.Color(0xfff4fa), 0.78);
  const baseDark = new THREE.Color(baseColor).multiplyScalar(0.74);
  const colors = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const t = clamp((v.y + h / 2) / h, 0, 1);
    c.copy(base).lerp(baseDark, 1 - smoothstep(0.0, 0.26, t));
    const band = smoothstep(0.58, 0.9, t);
    if (band > 0) c.lerp(cap, band);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const sx = r.range(1, 3.2);
  // Keep the cylinder's longitudinal seam continuous and map only the
  // walls onto the cliff face. Both flat caps sample an unmarked strip.
  const uv = g.attributes.uv, wallCount = g.groups[0].count;
  const repeats = Math.max(1, Math.round((rb + rt) * (1 + sx) * Math.PI / 90));
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i) * repeats + (index * 0.37) % 1;
    uv.setXY(i, u, i < wallCount ? uv.getY(i) : 1);
  }
  g.scale(sx, 1, 1);
  g.rotateY(r.range(0, Math.PI * 2));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.userData.h = h;
  mesh.userData.foot = rb * sx * 1.05;
  return mesh;
}

const WHITE = new THREE.Color(0xffffff);
const LENS_RIM_LIT = new THREE.Color(0x8dffe0);
const LENS_COLLAR_LIT = new THREE.Color(0xd8f6ff);
const HOLLOW_DAIS_LIT = new THREE.Color(0xe8f8ff);

export async function buildOutside(scene, { mats, rng: r, props }) {
  const group = new THREE.Group();
  // [root, movingParts] for each landmark; their static parts are merged
  // once the whole surface (and its API) is built.
  const landmarkParts = [];
  // Deferred landmark ink tasks; fixed outlines bake into landmark root space
  // in mergeLandmarks and attach incrementally via scheduleInkEdges.
  const pendingInk = [];
  const queueInk = (target, geo, inkAngle, inkMaterial = LANDMARK_INK_MAT) => {
    pendingInk.push({ target, geo, inkMaterial, inkAngle, layer: 1 });
  };
  const sharedMoteTex = moteTexture();
  const billboardMat = createBillboardMaterial(sharedMoteTex);
  const haloBatch = createHaloBatch(group, billboardMat, 16);
  const addHalo = (parent, opts) => haloBatch.add(parent, opts);
  const addMoteBurst = (parent, opts) => createMoteBurst(parent, { ...opts, material: billboardMat });
  const instEmissiveMat = createInstancedEmissiveMaterial(mats.base, { color: 0xffffff });
  const instEmissiveDoubleMat = createInstancedEmissiveMaterial(mats.base, { color: 0xffffff, side: THREE.DoubleSide });
  const vertexEmissiveMat = createEmissiveVertexMaterial(mats.mesaVertex);
  const _instColor = new THREE.Color();

  // circular curved planetary terrain cap (eliminates square flat-plane horizon in space!)
  const maxRad = 1200, rings = 132, segs = 192;
  const positions = [0, groundHeight(0, 0), 0];
  const uvs = [0.5, 0.5];
  const indices = [];
  for (let ri = 1; ri <= rings; ri++) {
    const t = ri / rings;
    const rad = maxRad * Math.pow(t, 1.35);
    const curveDrop = rad > 540 ? Math.pow((rad - 540) / (maxRad - 540), 2) * 165 : 0;
    for (let si = 0; si < segs; si++) {
      const ang = (si / segs) * Math.PI * 2;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      positions.push(x, groundHeight(x, z) - curveDrop, z);
      uvs.push(x / (maxRad * 2) + 0.5, z / (maxRad * 2) + 0.5);
    }
  }
  for (let si = 0; si < segs; si++) {
    const next = (si + 1) % segs;
    indices.push(0, 1 + next, 1 + si);
  }
  for (let ri = 1; ri < rings; ri++) {
    const r0 = 1 + (ri - 1) * segs;
    const r1 = 1 + ri * segs;
    for (let si = 0; si < segs; si++) {
      const next = (si + 1) % segs;
      indices.push(r0 + si, r0 + next, r1 + next);
      indices.push(r0 + si, r1 + next, r1 + si);
    }
  }
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  gg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  gg.setIndex(indices);
  gg.computeVertexNormals();
  const groundMat = mats.ground.clone();
  groundMat.map = sandTexture();
  groundMat.map.repeat.setScalar(maxRad * 2 / 12);
  const ground = new THREE.Mesh(gg, groundMat);
  ground.frustumCulled = false;
  group.add(ground);

  // mesaVertex also draws landmark batches. Give only the four cliff
  // quadrants a rock print and keep their existing independent culling.
  const cliffMat = mats.mesaVertex.clone();
  cliffMat.name = 'Serath strata';
  cliffMat.map = strataTexture();
  const mesasGroup = new THREE.Group();
  group.add(mesasGroup);

  let lastSurfaceFade = -1;
  const setSurfaceFade = (f) => {
    const clamped = clamp(f, 0, 1);
    if (Math.abs(clamped - lastSurfaceFade) < 0.002) return;
    lastSurfaceFade = clamped;
    const fading = clamped > 0.01;
    const op = 1 - clamped;
    for (const m of [groundMat, mats.mesa, mats.mesaFar, mats.mesaVertex, cliffMat]) {
      if (m.transparent !== fading) {
        m.transparent = fading;
        m.depthWrite = !fading;
        m.needsUpdate = true;
      }
      m.opacity = op;
    }
    const layer = fading ? 1 : 0;
    ground.layers.set(layer);
    mesasGroup.traverse((o) => { o.layers.set(layer); });
  };

  // the station's foundations, apron, and outlying base props
  // foundations stop 0.3 m below the deck so their tops never z-fight with the floor plates
  group.add(new THREE.Mesh(slabWithShaft(ROOM.W + 2.4, ROOM.D + 2.4, 3.1, -0.3), mats.base));
  const hallBase = new THREE.Mesh(new THREE.BoxGeometry(HALL.x1 - HALL.x0 + 1, 3.1, HALL.z1 - HALL.z0 + 1.6), mats.base);
  hallBase.position.set((HALL.x0 + HALL.x1) / 2, -1.85, (HALL.z0 + HALL.z1) / 2);
  group.add(hallBase);
  const podBase = new THREE.Mesh(new THREE.CylinderGeometry(POD.R + 0.6, POD.R + 1.2, 3.1, 24), mats.base);
  podBase.position.set(POD.cx, -1.85, POD.cz);
  group.add(podBase);
  const apron = new THREE.Mesh(new THREE.BoxGeometry(116, 0.5, 76), mats.apron);
  apron.position.set(-16, -3.0, -8);
  group.add(apron);

  const pb = props; // merged static props
  // landing pad with beacons and a walkway from the bay
  pb.cyl(9, 9.6, 0.5, 28, mats.base, PAD.x, -2.5, PAD.z, { angle: 60 });
  const ringGeo = new THREE.TorusGeometry(8.0, 0.09, 6, 48);
  ringGeo.rotateX(Math.PI / 2); ringGeo.translate(PAD.x, -2.22, PAD.z);
  pb.add(ringGeo, mats.lightWarm, { ink: false });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x = PAD.x + Math.cos(a) * 8.8, z = PAD.z + Math.sin(a) * 8.8;
    pb.cyl(0.08, 0.1, 1.0, 6, mats.frame, x, -1.75, z, { ink: false });
    pb.box(0.22, 0.22, 0.22, i % 3 === 0 ? mats.redLamp : mats.lightWarm, x, -1.15, z, { ink: false });
  }
  pb.box(aw + 0.8, 0.48, 6.4, mats.base, AIRLOCK_X, -2.5, -22.0);
  for (const dx of [-1.15, 1.15]) pb.box(0.08, 0.04, 5.6, mats.light, AIRLOCK_X + dx, -2.25, -21.7, { ink: false });

  // habitat domes, a tank farm, antenna masts, a dish, and a rover
  const dome = (x, z, rad, floor = -2.75) => {
    const g = new THREE.SphereGeometry(rad, 24, 9, 0, Math.PI * 2, 0, Math.PI / 2);
    g.translate(x, floor, z);
    pb.add(g, mats.hull, { angle: 60 });
    pb.cyl(rad + 0.3, rad + 0.6, 1.42, 24, mats.base, x, floor - 0.31, z, { angle: 60 });
    // Recessed observation band with narrow vertical mullions.
    pb.cyl(rad * 0.87, rad, rad * 0.27, 24, mats.dark, x, floor + rad * 0.41, z);
    pb.cyl(rad * 0.88, rad * 0.91, 0.12, 24, mats.shipTeal, x, floor + rad * 0.54, z);
    pb.cyl(rad * 0.19, rad * 0.29, 0.32, 12, mats.frame, x, floor + rad, z);
    for (let i = 1; i < 12; i++) {
      const a = i * Math.PI / 6;
      pb.box(0.16, rad * 0.33, 0.12, mats.hullDark,
        x + Math.sin(a) * rad * 0.94, floor + rad * 0.41, z + Math.cos(a) * rad * 0.94,
        { rotY: a, rotX: -0.45, ink: false });
    }
    pb.box(1.8, 2.28, 1.2, mats.frame, x, floor + 1.14, z + rad - 0.2);
    pb.box(1.32, 1.93, 0.12, mats.shipTeal, x, floor + 0.98, z + rad + 0.4);
    pb.box(1.12, 0.1, 0.08, mats.lightWarm, x, floor + 2.12, z + rad + 0.42, { ink: false });
  };
  dome(-22, -22, 4.5);
  dome(20, -26, 3.6);
  dome(-46, 12, 5.2);
  pb.box(7, 1.2, 1.4, mats.base, -30, -2.2, -2); // covered walkway stub toward the west dome
  for (let i = 0; i < 3; i++) {
    pb.cyl(1.3, 1.3, 6, 14, mats.hull, 17 + i * 3, -2.75 + 3, -13 + (i % 2) * 2, { angle: 60 });
    pb.cyl(1.4, 1.4, 0.3, 14, mats.rust, 17 + i * 3, 0.4, -13 + (i % 2) * 2, { angle: 60, ink: false });
  }
  for (const [x, z, hgt] of [[-12.5, -13, 7], [11, -14.5, 9], [-40, -12, 12]]) {
    pb.cyl(0.12, 0.22, hgt, 8, mats.frame, x, -2.75 + hgt / 2, z);
    pb.box(0.5, 0.2, 0.5, mats.frame, x, -2.75 + hgt * 0.7, z);
    pb.box(0.3, 0.3, 0.3, mats.redLamp, x, -2.75 + hgt + 0.2, z, { ink: false });
  }
  pb.cyl(0.25, 0.35, 2.2, 8, mats.frame, 12, -2.0, -16);
  const dishPivot = new THREE.Group();
  dishPivot.position.set(12, -1.2, -16);
  const dishGeo = new THREE.SphereGeometry(2.2, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3);
  dishGeo.rotateX(-Math.PI / 2 + 0.6);
  const dishMesh = new THREE.Mesh(dishGeo, mats.wall2);
  const dishFeed = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.4, 8), mats.shipTeal);
  dishFeed.rotation.x = 0.6;
  dishFeed.position.set(0, 0.7, 0.55);
  dishPivot.add(dishMesh, dishFeed);
  group.add(dishPivot);

  // dust motes drifting in the window light
  const moteCount = 360;
  const motePos = new Float32Array(moteCount * 3);
  const moteIdx = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = r.range(-7, 7);
    motePos[i * 3 + 1] = r.range(0.6, 4.6);
    motePos[i * 3 + 2] = r.range(-7.6, -2.2);
    moteIdx[i] = i;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aIndex', new THREE.BufferAttribute(moteIdx, 1));
  const moteUniforms = { uTime: { value: 0 } };
  const moteMat = new THREE.PointsMaterial({ color: 0xf6eefc, size: 0.05, map: moteTexture(), transparent: true, opacity: 0.55, depthWrite: false, alphaTest: 0.02 });
  moteMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, moteUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aIndex;\nuniform float uTime;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        transformed.x += sin(uTime * 0.3 + aIndex) * 0.25;
        transformed.y += sin(uTime * 0.5 + aIndex * 1.7) * 0.18;
        transformed.z += cos(uTime * 0.27 + aIndex * 0.6) * 0.25;`);
  };
  moteMat.customProgramCacheKey = () => 'ambient-bay-motes';
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.userData.uniforms = moteUniforms;
  motes.layers.set(1);
  motes.frustumCulled = false;
  group.add(motes);

  // mesas: a near ring across the window's field of view, a far hazy ring all round
  const camp = { x: 162, z: -290 };
  const road = [[6, -46], [40, -95], [95, -180], [150, -268]];
  const distToRoad = (px, pz) => distToRoadPath(px, pz, road);
  const blockers = [];
  const mesaBins = [[], [], [], []];
  const placeMesa = (m, x, z, scale = 1) => {
    const foot = m.userData.foot * Math.max(m.scale.x, m.scale.z);
    if (Math.hypot(x - camp.x, z - camp.z) < foot + 28 || distToRoad(x, z) < foot + 10) return;
    if (isNearLandmark(x, z, 'mesa', foot)) return; // the whole rock stays clear of every landmark
    m.position.set(x, groundHeight(x, z) + (m.userData.h * m.scale.y) / 2 - 0.6 * scale, z);
    // Bake the placement into the geometry and bin it by quadrant; the bins
    // are merged below, so the mesa field costs four draw calls, not one per mesa.
    m.updateMatrix();
    m.geometry.applyMatrix4(m.matrix);
    mesaBins[(x >= 0 ? 1 : 0) + (z >= 0 ? 2 : 0)].push(m.geometry);
    blockers.push({ x, z, r: foot, mesa: true });
  };
  for (let i = 0; i < 34; i++) {
    const a = Math.PI + r.range(-2.1, 2.1), dist = r.range(140, 360);
    placeMesa(makeMesa(r, i, cliffMat, 0xffd4d8), Math.sin(a) * dist, Math.cos(a) * dist);
  }
  for (let i = 0; i < 16; i++) {
    const a = r.range(0, Math.PI * 2), dist = r.range(420, 600);
    const m = makeMesa(r, 100 + i, cliffMat, 0xefd8fb);
    m.scale.set(r.range(2, 3.5), r.range(1.2, 2.2), r.range(2, 3.5));
    placeMesa(m, Math.sin(a) * dist, Math.cos(a) * dist, 1.6);
  }
  for (let i = 0; i < 44; i++) {
    const a = r.range(0, Math.PI * 2), dist = r.range(620, 1120);
    const m = makeMesa(r, 200 + i, cliffMat, r.chance(0.5) ? 0xffd4d8 : 0xefd8fb);
    m.scale.set(r.range(1.5, 4), r.range(1, 2.5), r.range(1.5, 4));
    placeMesa(m, Math.sin(a) * dist, Math.cos(a) * dist, 1.6);
  }
  const mesaGeos = [];
  for (const bin of mesaBins) {
    if (!bin.length) continue;
    const merged = mergeGeometries(bin);
    if (!merged) {
      // Never drop mesas whose blockers stand: fall back to one mesh each.
      for (const g of bin) {
        mesasGroup.add(new THREE.Mesh(g, cliffMat));
        mesaGeos.push(g);
      }
      continue;
    }
    for (const g of bin) g.dispose();
    merged.computeBoundingSphere();
    mesasGroup.add(new THREE.Mesh(merged, cliffMat));
    mesaGeos.push(merged);
  }
  const fieldBaker = createFieldBaker(mesaGeos);
  try {

  // --- a road out to the mining camp, with beacons
  const roadMat = mats.dark.clone();
  roadMat.name = 'Camp 04 road';
  roadMat.color.setHex(0xffffff);
  roadMat.map = roadTexture();
  // Carry the last paved strip into the cleared apron. Keep the distance
  // queries for encounters, foliage and scatter on the original route.
  pb.add(roadGeometry([...road, [camp.x - 5, camp.z + 12]]), roadMat, { ink: false });
  for (let i = 0; i < road.length - 1; i++) {
    const [x0, z0] = road[i], [x1, z1] = road[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(-(z1 - z0), x1 - x0);
    const n = Math.ceil(len / 6);
    for (let k = 0; k < n; k += 4) {
      const t = (k + 0.5) / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      for (const side of [-1, 1]) {
        const bx = x + Math.sin(ang) * side * 3.4, bz = z + Math.cos(ang) * side * 3.4;
        const by = groundHeight(bx, bz);
        pb.cyl(0.17, 0.23, 0.29, 6, mats.base, bx, by + 0.025, bz, { ink: false });
        pb.cyl(0.07, 0.1, 1.2, 6, mats.frame, bx, by + 0.6, bz, { ink: false });
        pb.cyl(0.095, 0.14, 0.22, 6, mats.rust, bx, by + 1.07, bz, { ink: false });
        pb.cyl(0.095, 0.095, 0.24, 6, mats.lightWarm, bx, by + 1.3, bz, { ink: false });
      }
    }
  }

  // --- mining camp
  const cy = groundHeight(camp.x, camp.z);
  pb.cyl(16, 17, 0.6, 24, mats.base, camp.x, cy + 0.2, camp.z, { angle: 60 });
  const tower = (x, z) => {
    for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) pb.box(0.35, 16, 0.35, mats.frame, x + dx, cy + 8.5, z + dz);
    for (let i = 0; i < 4; i++) {
      const rotY = i * Math.PI / 2;
      const px = x + 2 * Math.sin(rotY), pz = z + 2 * Math.cos(rotY);
      for (const yy of [5, 10, 15]) {
        pb.box(4.4, 0.29, 0.36, mats.rust, px, cy + yy, pz, { rotY });
        pb.box(0.19, 6.3, 0.22, mats.hullDark, px, cy + yy - 2.5, pz,
          { rotY, rotZ: yy === 10 ? 0.67 : -0.67 });
      }
    }
    pb.box(4.6, 0.47, 4.6, mats.frame, x, cy + 16.31, z);
    pb.box(3.2, 2.2, 3.2, mats.hull, x, cy + 17.6, z);
    pb.box(3.3, 0.63, 3.3, mats.shipTeal, x, cy + 17.91, z);
    pb.cyl(0.26, 0.56, 0.2, 8, mats.base, x, cy + 18.79, z);
    pb.box(0.3, 0.3, 0.3, mats.redLamp, x, cy + 19, z, { ink: false });
    pb.cyl(0.68, 0.4, 6, 10, mats.dark, x, cy + 13.12, z);
    for (const yy of [2, 4.76, 10.31, 10.93, 15.54]) {
      pb.cyl(0.79, 0.9, 0.37, 10, mats.rust, x, cy + yy, z);
    }
    pb.cyl(0.5, 0.9, 5, 10, mats.hullDark, x, cy + 2.5, z);
    pb.cyl(1.05, 1.64, 0.79, 10, mats.frame, x, cy + 0.89, z);
  };
  tower(camp.x, camp.z);
  dome(camp.x - 11, camp.z + 6, 4.2, cy + 0.5);
  for (let i = 0; i < 3; i++) {
    const tx = camp.x + 9 + i * 3.2, tz = camp.z - 8;
    pb.cyl(1.4, 1.4, 5, 12, mats.hull, tx, cy + 2.5, tz, { angle: 60 });
    pb.cyl(0.66, 1.44, 0.56, 12, mats.hullDark, tx, cy + 5.26, tz);
    pb.cyl(0.53, 0.61, 0.3, 8, mats.frame, tx, cy + 5.67, tz);
    pb.cyl(1.46, 1.54, 1.62, 12, mats.frame, tx, cy - 0.14, tz);
    pb.cyl(1.42, 1.42, 0.54, 12, mats.shipTeal, tx, cy + 3.94, tz);
  }
  // Match the moving ore's endpoints in Life. Support the belt at both
  // ends inside the extractor and bin footprints, keeping the way open.
  const beltYaw = -Math.atan2(7.8, 9.8), beltPitch = Math.atan2(4.1, Math.hypot(9.8, 7.8));
  const belt = { rotY: beltYaw, rotZ: beltPitch };
  pb.box(13.7, 0.32, 1.53, mats.frame, camp.x + 5.7, cy + 2.49, camp.z + 6.5, belt);
  for (const side of [-0.81, 0.81]) {
    pb.box(13.7, 0.46, 0.15, mats.shipTeal, camp.x + 5.7 + side * Math.sin(beltYaw),
      cy + 2.55, camp.z + 6.5 + side * Math.cos(beltYaw), belt);
  }
  const binX = camp.x + 11, binZ = camp.z + 11;
  pb.cyl(2.21, 2.49, 1.54, 10, mats.frame, binX, cy - 0.23, binZ);
  pb.cyl(1.82, 2.11, 3.5, 10, mats.rust, binX, cy + 2.19, binZ);
  pb.cyl(2.3, 1.74, 0.73, 10, mats.hullDark, binX, cy + 4.2, binZ);
  pb.cyl(2.34, 2.34, 0.24, 10, mats.frame, binX, cy + 4.67, binZ);
  for (const yy of [0.81, 3.48]) pb.cyl(2.17, 2.17, 0.21, 10, mats.frame, binX, cy + yy, binZ);
  for (const [dx, dz] of [[-9, -9], [12, 0], [0, 13]]) { pb.cyl(0.1, 0.14, 4, 6, mats.frame, camp.x + dx, cy + 2, camp.z + dz, { ink: false }); pb.box(0.3, 0.3, 0.3, mats.lightWarm, camp.x + dx, cy + 4.2, camp.z + dz, { ink: false }); }
  blockers.push({ x: camp.x, z: camp.z, r: 3.2, tall: true }, { x: camp.x - 11, z: camp.z + 6, r: 5 }, { x: camp.x + 12, z: camp.z - 8, r: 5 }, { x: camp.x + 11, z: camp.z + 11, r: 3 });

  // --- Resonant Choir Spire: a rare triple-axis crystal landmark on the plains
  // beside the road — three silvered pillars fan off a shared dais with a small
  // satellite cluster, a quiet landmark that gives the camp approach a second
  // point of interest. Distinct from the Signal Ridge beacon (dark rock with a
  // red lamp): the spire is all crystal, and it breathes with a slow pulse.
  // Unlike the unnumbered crystal clusters it is not scan-able — the spire has
  // its own interactable (it reveals a rare species and rings the full chorus).
  const spire = SPIRE;
  const spireY = groundHeight(spire.x, spire.z);
  // Dais plate (merged into the static props so it shares one draw call)
  pb.cyl(3.1, 4.0, 1.1, 20, mats.base, spire.x, spireY + 0.42, spire.z, { angle: 60 });
  const spireCrystal = mats.crystalCyan.clone();
  spireCrystal.transparent = true;
  spireCrystal.opacity = 0.9;
  const spireDaisRing = mats.lightWarm.clone();
  const spireGroup = new THREE.Group();
  spireGroup.position.set(spire.x, spireY, spire.z);
  // Sparse ink edges so the spires read as outlined toon geometry
  const addInk = (mesh) => {
    queueInk(mesh, mesh.geometry, 24);
  };
  // Three spires fanned in the three axes — tallest at centre, shorter flanks
  const spireDefs = [
    { h: 13.5, r: 1.08, tilt: 0.0, az: 0 },
    { h: 10.2, r: 0.84, tilt: 0.16, az: (Math.PI * 2) / 3 },
    { h: 7.6, r: 0.66, tilt: 0.21, az: (Math.PI * 4) / 3 },
  ];
  for (const def of spireDefs) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(def.r, def.h, 9), spireCrystal);
    cone.geometry.translate(0, def.h / 2, 0);
    cone.rotation.z = -def.tilt;
    const holder = new THREE.Group();
    holder.rotation.y = def.az;
    holder.add(cone);
    holder.position.y = 0.92;
    spireGroup.add(holder);
    addInk(cone);
  }
  // Satellite spires at the base, sharing the breathing crystal
  for (const [sx, sz, sh, sr] of [[2.2, 0.5, 2.6, 0.3], [-1.9, -1.5, 1.8, 0.26], [0.6, 2.5, 2.1, 0.22]]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(sr, sh, 7), spireCrystal);
    cone.geometry.translate(0, sh / 2, 0);
    cone.position.set(sx, 0.9, sz);
    spireGroup.add(cone);
    addInk(cone);
  }
  // The dais ring lights up with the hold — a thin gold collar at the plate's rim
  const daisRing = new THREE.Mesh(new THREE.TorusGeometry(3.18, 0.09, 6, 40), spireDaisRing);
  daisRing.rotation.x = Math.PI / 2;
  daisRing.position.y = 0.95;
  spireGroup.add(daisRing);
  setLandmarkLayers(spireGroup);
  landmarkParts.push([spireGroup, []]);
  group.add(spireGroup);
  blockers.push({ x: spire.x, z: spire.z, r: 3.4 });
  const choirPulse = addChoirPulse(group, spire.x, spireY, spire.z);
  // The spire breathes on its own (a slow emissive pulse) and holds its
  // lit state after resonance — the world's persistent state, like the beacon.
  let spirePhase = 0;
  let spireLitGlow = 0;
  const updateSpire = (dt) => {
    spirePhase += dt;
    choirPulse.update(dt);
    const target = choirPulse.isHeld() ? 1 : 0;
    spireLitGlow = damp(spireLitGlow, target, 1.8, dt);
    const breathe = 0.5 + 0.5 * Math.sin(spirePhase * 1.9);
    spireCrystal.opacity = 0.78 + 0.1 * breathe + spireLitGlow * 0.16;
    spireDaisRing.color.setHex(0xffd27a).lerp(WHITE, spireLitGlow * 0.35 + breathe * 0.12);
  };


  // --- Piezo Cavity: a hidden resonance landmark in the crystal field, revealed
  // by the relay black box ("Deep-mantle piezo-crystal cavity detected beneath
  // Kestrel basin. Resonance peaks during low-sun passes."). Unlike the beacon
  // and the spire — persistent lit states — the cavity is a derived one: it
  // shimmers and hums only while the sun sits low, like a tuning fork struck
  // by the twilight. A basalt crater with its maw facing the road, four
  // deep-indigo piezo crystals and a central emitter post that drinks the
  // light. Not scan-able — it has its own interactable (it listens, like the
  // spire rings and the beacon re-arms).
  const cavity = CAVITY;
  const cavityY = groundHeight(cavity.x, cavity.z);
  // Collar plate (merged into the static props so it shares one draw call)
  pb.cyl(6.3, 7.3, 0.85, 26, mats.dark, cavity.x, cavityY + 0.2, cavity.z, { angle: 60 });
  // Sunken dark floor — a disc slightly above the collar so it reads as the
  // crater's floor rather than a slab on top of the plains.
  const cavityFloor = new THREE.Mesh(
    new THREE.CircleGeometry(4.7, 26),
    new THREE.MeshBasicMaterial({ color: 0x241b33 })
  );
  cavityFloor.rotation.x = -Math.PI / 2;
  cavityFloor.position.set(cavity.x, cavityY + 0.68, cavity.z);
  group.add(cavityFloor);
  // Rim ledges: a ring of tapered basalt pillars with a gap facing the road,
  // so the crater opens toward the approach. A fixed azimuth keeps the gap
  // pointed at the road rather than letting the seed rotate it away.
  const GAP_AZ = 0.83;
  for (let i = 0; i < 6; i++) {
    const az = (i / 6) * Math.PI * 2;
    const gap = Math.abs(((az - GAP_AZ + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (gap < 0.62) continue; // leave the maw open toward the road
    const lx = cavity.x + Math.sin(az) * 5.05;
    const lz = cavity.z + Math.cos(az) * 5.05;
    const lh = 1.55 + (i % 3) * 0.42;
    const ly = groundHeight(lx, lz);
    pb.cyl(0.95, 1.45, lh, 7, mats.rock, lx, ly + lh / 2 - 0.1, lz, { angle: 40 });
  }
  const cavityCrystal = new THREE.MeshBasicMaterial({ color: 0x8f7be8, transparent: true, opacity: 0.66 });
  const cavityGroup = new THREE.Group();
  cavityGroup.position.set(cavity.x, cavityY, cavity.z);
  // Four piezo crystals at the crater's edge — deep-indigo, distinct from the
  // lilac and cyan fields — leaning slightly outward like a ring. Sparse ink
  // edges so the spires read as outlined toon geometry, like the Choir Spire.
  for (let i = 0; i < 4; i++) {
    const az = (i / 4) * Math.PI * 2 + 0.62;
    const ch = 2.3 + (i % 2) * 0.9;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.5, ch, 7), cavityCrystal);
    cone.geometry.translate(0, ch / 2, 0);
    queueInk(cone, cone.geometry, 30);
    const holder = new THREE.Group();
    holder.rotation.y = az;
    holder.add(cone);
    holder.position.set(Math.sin(az) * 2.55, 0.66, Math.cos(az) * 2.55);
    // Lean the crystal slightly outward away from the crater centre, like a
    // ring of crystals rippling outward from the emitter.
    holder.rotation.x = 0.12;
    cavityGroup.add(holder);
  }
  // Central emitter post — dark shaft with a glowing aperture — plus an
  // additive pool of violet light and a thin beam that only lives in twilight.
  const cavityShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.46, 2.3, 8), mats.frame);
  cavityShaft.position.set(0, 0.68 + 1.15, 0);
  cavityGroup.add(cavityShaft);
  const tipMat = new THREE.MeshBasicMaterial({ color: 0xb79cff });
  const cavityTip = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.62, 8), tipMat);
  cavityTip.position.set(0, 0.68 + 2.3 + 0.31, 0);
  cavityGroup.add(cavityTip);
  queueInk(cavityShaft, cavityShaft.geometry, 24);
  // Additive pool of light at the emitter base, riding the bloom pass.
  const poolMat = new THREE.MeshBasicMaterial({ color: 0xb79cff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const pool = new THREE.Mesh(new THREE.CircleGeometry(2.1, 26), poolMat);
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0, 0.74, 0);
  pool.visible = false;
  pool.layers.set(1);
  cavityGroup.add(pool);
  // Thin, low additive beam rising from the aperture — a much quieter
  // counterpart to the spire's lit pillar, kept subordinate to it.
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xb79cff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const cavityBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.3, 9.2, 10, 1, true), beamMat);
  cavityBeam.position.set(0, 2.55 + 4.6, 0);
  cavityBeam.visible = false;
  cavityBeam.layers.set(1);
  cavityGroup.add(cavityBeam);
  setLandmarkLayers(cavityGroup);
  landmarkParts.push([cavityGroup, [pool, cavityBeam]]);
  pool.layers.set(1); cavityBeam.layers.set(1);
  group.add(cavityGroup);
  // One-shot expanding ring on listen — violet, rising off the collar like
  // the beacon's shimmer but quieter and faster.
  const cavityRingMat = new THREE.MeshBasicMaterial({ color: 0xc8a6ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const cavityRing = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.5, 40), cavityRingMat);
  cavityRing.rotation.x = -Math.PI / 2;
  // Elevated just above the rim, so the ring expands as a signal wake over the
  // crater rather than a ripple that clips through the ledges.
  cavityRing.position.set(cavity.x, cavityY + 2.55, cavity.z);
  cavityRing.visible = false;
  cavityRing.userData.maxScale = 1 + 3.6;
  cavityRing.layers.set(1);
  group.add(cavityRing);
  // Only the crystal tips reach this height. The twilight beam is light.
  blockers.push({ x: cavity.x, z: cavity.z, r: 5.0, y1: cavityY + 3.86 });

  // Resonance is derived from the sun — the landmark is never in a stored
  // lit state. The listen interactable (registered in main.js) is what
  // rings the ring and records the milestone.
  let cavPhase = 0;
  let cavityRes = 0;
  let ringT = 1;
  const RING_DUR = 1.9;
  const updateCavity = (dt, sun = 0.3) => {
    cavPhase += dt;
    // Twlight ramp: starts below 0.30, deepens to full resonance at 0.10.
    const target = clamp((0.30 - sun) / 0.20, 0, 1);
    cavityRes = damp(cavityRes, target, 2.2, dt);
    const breathe = 0.5 + 0.5 * Math.sin(cavPhase * 2.7);
    cavityCrystal.opacity = 0.40 + breathe * 0.10 + cavityRes * 0.42;
    tipMat.color.setRGB(0.50 + cavityRes * 0.5, 0.42 + cavityRes * 0.35, 1.0);
    const resonating = cavityRes > 0.06;
    const glowOpacity = cavityRes * (0.11 + 0.05 * breathe);
    beamMat.opacity = glowOpacity;
    cavityBeam.visible = resonating;
    poolMat.opacity = cavityRes * 0.10;
    pool.visible = resonating;
    // One-shot ring: rises and fades once, fired by pulse().
    if (ringT < 1) {
      ringT = Math.min(1, ringT + dt / RING_DUR);
      const u = ringT;
      cavityRing.scale.setScalar(1 + u * 3.6);
      cavityRingMat.opacity = (1 - u) * 0.3;
      if (u >= 1) { cavityRing.visible = false; cavityRing.scale.setScalar(1); cavityRingMat.opacity = 0; }
    }
  };
  const pulseCavity = () => { ringT = 0; cavityRing.visible = true; };
  const resetCavity = () => {
    ringT = 1;
    cavityRes = 0;
    cavityRing.visible = false;
    cavityRing.scale.setScalar(1);
    cavityRingMat.opacity = 0;
    cavityBeam.visible = false;
    beamMat.opacity = 0;
    pool.visible = false;
    poolMat.opacity = 0;
    cavityCrystal.opacity = 0.40;
  };

  // --- Meridian Lens: a slender survey post on the ridge east of the beacon, a
  // landmark that the surveyor aligns to survey the frontier. Distinct from the
  // Signal Ridge beacon (dark rock, red lamp) and the Choir Spire (crystals):
  // a tapered frame mast carrying a glass lens head that slowly sweeps the
  // plains like a meridian instrument. Aligning it rings the lens itself and
  // answers every landmark in the field with a one-shot ping — the whole
  // frontier answers a survey. Not a scan target: it has its own interactable.
  const lens = LENS;
  const lensY = groundHeight(lens.x, lens.z);
  pb.cyl(2.1, 2.7, 0.85, 16, mats.base, lens.x, lensY + 0.42, lens.z, { angle: 60 });
  pb.cyl(0.44, 0.80, 8.2, 8, mats.frame, lens.x, lensY + 4.95, lens.z, { angle: 40 });
  // A collar band around the mast where the survey ladder meets the dais.
  pb.cyl(0.62, 0.74, 0.55, 10, mats.wall2, lens.x, lensY + 0.98, lens.z, { angle: 40 });
  // Short neck from mast top to the head — the head lives in the group below so
  // it can sweep slowly on its own.
  pb.cyl(0.26, 0.38, 0.9, 8, mats.frame, lens.x, lensY + 8.75, lens.z, { angle: 40 });
  // Counterweight arm and weight stub, one side of the head — a meridian
  // instrument, not a beacon.
  pb.box(1.9, 0.22, 0.22, mats.frame, lens.x + 1.15, lensY + 9.0, lens.z, { rotY: 0.5, ink: false });
  pb.box(0.5, 0.5, 0.5, mats.wall2, lens.x + 2.0, lensY + 9.0, lens.z - 0.47, { rotY: 0.5, ink: false });
  // The head group: a flat glass lens disc with a light rim ring and an ink
  // edge, tilted slightly skyward. It sweeps ±0.55 rad on its own so the
  // instrument reads as alive even when idle.
  const lensGlass = new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.78 });
  const lensRim = mats.light.clone();
  const lensGroup = new THREE.Group();
  lensGroup.position.set(lens.x, lensY + 9.35, lens.z);
  const lensDisc = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.24, 22), lensGlass);
  const lensRimMesh = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.13, 6, 30), lensRim);
  lensRimMesh.rotation.x = Math.PI / 2;
  queueInk(lensDisc, lensDisc.geometry, 24);
  lensGroup.add(lensRimMesh, lensDisc);
  group.add(lensGroup);
  // Dais collar ring: a thin light band at the dais rim that lights up with
  // the hold — the lens's equivalent of the spire's dais ring.
  const lensCollar = mats.lightWarm.clone();
  const lensDaisRing = new THREE.Mesh(new THREE.TorusGeometry(2.28, 0.085, 6, 36), lensCollar);
  lensDaisRing.rotation.x = Math.PI / 2;
  lensDaisRing.position.set(lens.x, lensY + 0.9, lens.z);
  lensDaisRing.visible = false;
  group.add(lensDaisRing);
  blockers.push({ x: lens.x, z: lens.z, r: 2.2 });
  const lensPulse = addHeldBeamPulse(group, lens.x, lensY, lens.z, {
    ring: { color: 0x8dffe0, inner: 2.0, outer: 2.55, segs: 44, lift: 0.14, dur: 2.1, grow: 4.6, opacity: 0.42 },
    beam: { color: 0x8dffe0, top: 0.5, bottom: 1.05, height: 34, radial: 10, lift: 20.5, fade: 1.4, base: 0.16, flicker: 0.05, flickerHz: 2.6, sway: 0.10, swayHz: 2.0 },
  });

  // The lens breathes on its own — the head sweeps slowly like an idle
  // meridian instrument, the collar brightens with the hold. A fresh expedition
  // disarms it through reset: the hold, the one-shot ring and beam, and every
  // derived state (glow, dais ring, colors) are dropped at once.
  let lensPhase = 0;
  let lensGlow = 0;
  const updateLens = (dt) => {
    lensPhase += dt;
    lensPulse.update(dt);
    const target = lensPulse.isHeld() ? 1 : 0;
    lensGlow = damp(lensGlow, target, 1.8, dt);
    lensGroup.rotation.y = Math.sin(lensPhase * 0.7) * 0.55;
    lensGlass.opacity = 0.62 + 0.16 * (0.5 + 0.5 * Math.sin(lensPhase * 2.3)) + lensGlow * 0.14;
    lensRim.color.setHex(0xd8f6ff).lerp(LENS_RIM_LIT, lensGlow * 0.65 + 0.15 * Math.sin(lensPhase * 1.7));
    lensCollar.color.setHex(0xffe9c4).lerp(LENS_COLLAR_LIT, lensGlow * 0.7 + 0.1 * Math.sin(lensPhase * 2.3));
    lensDaisRing.visible = lensGlow > 0.01;
  };
  const resetLens = () => {
    lensPulse.reset?.();
    lensPhase = 0;
    lensGlow = 0;
    lensGlass.opacity = 0.62;
    lensRim.color.setHex(0xd8f6ff);
    lensCollar.color.setHex(0xffe9c4);
    lensDaisRing.visible = false;
    lensGroup.rotation.y = 0;
  };

  // --- Windvane: the Signal Ridge weather instrument — a slim mast on a
  // collar dais carrying a rotating vane head, on the roadside ridge east of
  // the lens. Distinct from the waymark (beacon) and the survey post (lens):
  // the vane reads the wind that carries the dust front across the plains.
  // Derived from the air itself — never a stored hold — so it is not armed
  // by the player, only logged: the ridge is instrumented, not armed. Not
  // scan-able — it has its own interactable (it logs the wind).
  const windvane = WINDVANE;
  const windvaneY = groundHeight(windvane.x, windvane.z);
  // Dais plate and mast (merged into the static props so it shares a draw call)
  pb.cyl(2.0, 2.6, 0.8, 15, mats.base, windvane.x, windvaneY + 0.4, windvane.z, { angle: 60 });
  pb.cyl(0.34, 0.55, 8.0, 8, mats.frame, windvane.x, windvaneY + 4.7, windvane.z, { angle: 40 });
  // Collar band at the foot of the mast — the instrument's mounting flange.
  pb.cyl(0.5, 0.62, 0.5, 9, mats.wall2, windvane.x, windvaneY + 1.1, windvane.z, { angle: 40 });
  // The vane head: a horizontal arrow arm with a flattened nose, a small tail
  // vane and an ink edge — in a group that rotates on its own so the
  // instrument reads as alive even while idle. The arrowhead points into the
  // wind (toward the drift's source).
  const windSource = { x: -0.68, z: 0.73 }; // the dust drift runs toward (+x, -z)
  const windYaw = Math.atan2(-windSource.z, windSource.x); // local +X -> the wind source
  const vaneHead = new THREE.Group();
  vaneHead.position.set(windvane.x, windvaneY + 8.95, windvane.z);
  const armGeo = new THREE.BoxGeometry(2.7, 0.11, 0.16);
  const arm = new THREE.Mesh(armGeo, mats.frame);
  arm.position.set(0.75, 0, 0);
  vaneHead.add(arm);
  queueInk(arm, armGeo, 24);
  const noseGeo = new THREE.ConeGeometry(0.24, 0.72, 6);
  noseGeo.rotateZ(-Math.PI / 2);
  noseGeo.translate(2.24, 0, 0);
  const nose = new THREE.Mesh(noseGeo, mats.lightWarm);
  vaneHead.add(nose);
  const tailGeo = new THREE.BoxGeometry(0.72, 0.5, 0.07);
  const tail = new THREE.Mesh(tailGeo, mats.wall2);
  tail.position.set(-0.62, 0, 0);
  vaneHead.add(tail);
  queueInk(tail, tailGeo, 24);
  vaneHead.rotation.y = windYaw;
  setLandmarkLayers(vaneHead);
  landmarkParts.push([vaneHead, []]);
  group.add(vaneHead);
  // The one-shot signal ring, fired when a wind reading is logged.
  const windPulse = addRingPulse(group, windvane.x, windvaneY, windvane.z, { color: 0xffc27a, inner: 1.7, outer: 2.3, segs: 40, lift: 0.14, dur: 1.7, grow: 4.2, opacity: 0.45 });
  blockers.push({ x: windvane.x, z: windvane.z, r: 2.0 });

  // The vane always reads the wind: its head sweeps on a slow wobble around
  // the wind bearing. A logged reading snaps it exactly onto the bearing for
  // a beat — the snapshot of the wind — then it drifts back to idle. The
  // ring is a one-shot, like the cavity's.
  let windPhase = 0;
  let snapT = 0;
  const SNAP_DUR = 1.15;
  const updateWindvane = (dt) => {
    windPhase += dt;
    windPulse.update(dt);
    if (snapT > 0) {
      snapT = Math.max(0, snapT - dt);
      vaneHead.rotation.y += (windYaw - vaneHead.rotation.y) * Math.min(1, dt * 14);
    } else {
      const wobble = Math.sin(windPhase * 0.55) * 0.34 + Math.sin(windPhase * 1.65 + 1.2) * 0.11;
      const target = windYaw + wobble;
      vaneHead.rotation.y += (target - vaneHead.rotation.y) * Math.min(1, dt * 3.2);
    }
  };
  const pulseWindvane = () => { snapT = SNAP_DUR; windPulse.pulse(); };

  // --- The Sundial: the third instrument on the Signal Ridge, on the roadside
  // ridge between the Meridian Lens and the Windvane. A flared dial face on a
  // granite plinth carrying a gnomon that tracks the sun live — the only
  // landmark that reads the sky itself. Derived from the sun, never armed:
  // the instrument breathes warm as the player nears and the survey logs the
  // sun once. Distinct from the lens (a survey post), the vane (a weather
  // instrument) and every waymark: a clock, not a beacon — a dial that turns
  // the day into a line. Not scan-able — it has its own interactable (it logs
  // the sun). Declared at module scope (DIAL) for the placement loops.
  const dialY = groundHeight(DIAL.x, DIAL.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the dial sits on the plains rather
  // than floating on top of the terrain.
  pb.cyl(2.9, 3.35, 0.42, 22, mats.base, DIAL.x, dialY + 0.21, DIAL.z, { angle: 60 });
  // Tapered granite plinth and a collar band at its foot — the instrument's
  // mount, not a building.
  pb.cyl(0.66, 1.02, 2.35, 12, mats.frame, DIAL.x, dialY + 0.42 + 1.175, DIAL.z, { angle: 40 });
  pb.cyl(0.80, 0.92, 0.40, 12, mats.wall2, DIAL.x, dialY + 0.42 + 0.20, DIAL.z, { angle: 40 });
  // The dial group: face, tick marks, gnomon and shadow wedge, kept in one
  // group so the landmark reads as a single instrument.
  const dialGroup = new THREE.Group();
  dialGroup.position.set(DIAL.x, dialY, DIAL.z);
  const dialFaceMat = mats.base.clone();
  dialFaceMat.color.setHex(0xece0c4);
  const dialFace = new THREE.Mesh(new THREE.CylinderGeometry(1.52, 1.52, 0.16, 28), dialFaceMat);
  dialFace.position.y = 0.42 + 2.35 + 0.08;
  queueInk(dialFace, dialFace.geometry, 24);
  dialGroup.add(dialFace);
  // Twelve hour ticks around the rim — a real dial, not a blank disc. Each
  // tick is a slim box standing on the face, raked radially.
  // The ticks never move, so they are baked into one mesh (one draw call).
  const tickMat = mats.dark.clone();
  const tickGeos = [];
  for (let i = 0; i < 12; i++) {
    const az = (i / 12) * Math.PI * 2;
    const g = new THREE.BoxGeometry(0.075, 0.09, 0.26);
    g.rotateY(az);
    g.translate(Math.sin(az) * 1.28, dialFace.position.y + 0.13, Math.cos(az) * 1.28);
    tickGeos.push(g);
  }
  const dialTicks = new THREE.Mesh(mergeGeometries(tickGeos), tickMat);
  for (const g of tickGeos) g.dispose();
  dialGroup.add(dialTicks);
  // The warm collar band at the foot of the dial face — a thin glass line
  // that brightens with the proximity shimmer, the dial's own light.
  const dialBandMat = new THREE.MeshBasicMaterial({ color: 0xffca6a, transparent: true, opacity: 0.28 });
  const dialBand = new THREE.Mesh(new THREE.TorusGeometry(1.58, 0.055, 6, 40), dialBandMat);
  dialBand.rotation.x = Math.PI / 2;
  dialBand.position.y = 0.42 + 2.35 + 0.10;
  dialGroup.add(dialBand);
  // A thin warm rim-veil at the dais edge, brightening as the dial shimmers.
  const { mat: dialRimMat } = addRimVeil(dialGroup, {
    light: mats.light, color: 0xffe2a8, opacity: 0.12, radius: 3.12, tube: 0.06, segments: 46, y: 0.46,
  });
  // The gnomon: a slim post with a light arm and a small tip, parked at the
  // dial's centre. It tracks the sun — a real gnomon, not a painted line — so
  // the dial visibly reads the sky as it sweeps across it.
  const gnomonGroup = new THREE.Group();
  gnomonGroup.position.set(0, dialFace.position.y + 0.10, 0);
  const gnomonPost = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.10, 0.60, 8), mats.frame);
  gnomonPost.position.y = 0.30;
  const gnomonArmGeo = new THREE.BoxGeometry(1.34, 0.075, 0.13);
  gnomonArmGeo.translate(0.36, 0, 0); // spans from -0.31 to +1.03
  const gnomonArm = new THREE.Mesh(gnomonArmGeo, mats.frame);
  gnomonArm.position.y = 0.62;
  queueInk(gnomonArm, gnomonArmGeo, 24);
  const gnomonNoseGeo = new THREE.ConeGeometry(0.11, 0.32, 6);
  gnomonNoseGeo.rotateZ(-Math.PI / 2);
  gnomonNoseGeo.translate(1.14, 0, 0);
  const gnomonNose = new THREE.Mesh(gnomonNoseGeo, mats.lightWarm);
  gnomonNose.position.y = 0.62;
  gnomonGroup.add(gnomonPost, gnomonArm, gnomonNose);
  // The shadow: a thin dark wedge lying on the face, falling opposite the arm
  // (the gnomon's shadow, not a painted mark). It lengthens at low sun and
  // fades out in the dark. A child of the gnomon group, so it sweeps with the
  // arm exactly as a real dial's shadow would.
  const dialShadowMat = new THREE.MeshBasicMaterial({ color: 0x241c2e, transparent: true, opacity: 0, depthWrite: false });
  const shadowGeo = new THREE.BoxGeometry(1.34, 0.018, 0.20);
  shadowGeo.translate(-0.535, 0, 0); // spans from -1.12 to +0.05
  const dialShadow = new THREE.Mesh(shadowGeo, dialShadowMat);
  dialShadow.position.y = -0.015;
  gnomonGroup.add(dialShadow);
  dialGroup.add(gnomonGroup);
  setLandmarkLayers(dialGroup);
  landmarkParts.push([dialGroup, [gnomonGroup]]);
  group.add(dialGroup);
  const dialPulse = addRingPulse(group, DIAL.x, dialY, DIAL.z, { color: 0xffe2a8, inner: 1.9, outer: 2.45, segs: 52, lift: 0.45, dur: 2.3, grow: 4.8, opacity: 0.40 });
  // Keep the gnomon clear of the player's approach — the dial is a quiet
  // place to read the sun, not a walkable corridor.
  blockers.push({ x: DIAL.x, z: DIAL.z, r: 1.9 });

  // The dial reads the sun: the gnomon sweeps onto the bearing, the shadow
  // wedge lengthens and fades with the light, and the rim veil and sun band
  // breathe with proximity. Derived, never stored.
  let dialGlow = 0;
  const updateDial = (dt, shimmer = 0, sun = 0.3) => {
    dialPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    dialGlow = damp(dialGlow, target, 2.2, dt);
    // The gnomon sweeps onto the sun's azimuth — the dial turns with the sky.
    const sunYaw = Math.atan2(-dir.z, dir.x);
    gnomonGroup.rotation.y += (sunYaw - gnomonGroup.rotation.y) * Math.min(1, dt * 2.4);
    // The shadow lengthens at low sun and fades in the dark.
    const daylight = clamp((sun - 0.08) / 0.30, 0, 1);
    dialShadowMat.opacity = daylight * 0.55;
    dialShadow.scale.x = 0.45 + (1 - clamp(sun, 0, 1)) * 0.60;
    dialRimMat.opacity = 0.12 + dialGlow * 0.40;
    dialBandMat.opacity = 0.28 + dialGlow * 0.52;
  };
  const pulseDial = () => { dialPulse.pulse(); };
  const resetDial = () => {
    dialPulse.reset?.();
    dialGlow = 0;
    dialRimMat.opacity = 0.12;
    dialBandMat.opacity = 0.28;
    dialShadowMat.opacity = 0;
    dialShadow.scale.x = 0.45 + (1 - 0.3) * 0.60;
  };

  // --- Stillwater Lagoon: a shallow mirror-still pool in the open western
  // plains — a level basin carved into the terrain, a glossy teal-violet
  // skin, a ring of stones and leaning teal sedges at the rim, and a shore
  // cup on a leaning dais facing the water. Derived, never a stored hold: the
  // lagoon reads the air AND the player — the water holds still and breathing,
  // the dais rim breathes with proximity, and a fresh expedition drops only
  // the one-shot ripple, the veil and the glow. Distinct from the Dry Well
  // (a cold shaft) and the Pale Crag (a pale face): a still body of water
  // with a surveyor's drinking trough, the frontier's own weather you can sip.
  const lagoonY = groundHeight(LAGOON.x, LAGOON.z);
  // Glossy skin: a custom shader — a teal breath with a slow lap drifting
  // across it, so the water holds still like a mirror while it breathes.
  const lagoonUniforms = { uTime: { value: 0 } };
  const lagoonMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: lagoonUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vLocal;
      void main() {
        // The disc is flat in the XY plane before the mesh rotation, so the
        // local position gives a clean -1..1 coordinate across the water
        // without relying on the CircleGeometry UV mapping.
        vLocal = vec2(position.x, position.y) / 10.6;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vLocal;
      void main() {
        float r2 = dot(vLocal, vLocal);
        if (r2 > 1.0) discard;
        float lap = 0.5 + 0.5 * sin((vLocal.x * 1.4 + vLocal.y * 0.6) * 8.5 + uTime * 0.8 + sin(uTime * 0.33 + vLocal.x * 3.5) * 0.8);
        float deep = 1.0 - r2 * 0.55;
        vec3 deepCol = vec3(0.045, 0.13, 0.30);
        vec3 teal = vec3(0.22, 0.74, 0.68);
        vec3 col = mix(teal, deepCol, deep);
        col += teal * lap * 0.16;
        col += vec3(0.62, 0.95, 0.86) * smoothstep(0.74, 0.98, r2) * 0.30;
        gl_FragColor = vec4(col, 0.92);
      }`,
  });
  const lagoonWater = new THREE.Mesh(new THREE.CircleGeometry(LAGOON.r, 36), lagoonMat);
  lagoonWater.rotation.x = -Math.PI / 2;
  lagoonWater.position.set(LAGOON.x, lagoonY + 0.22, LAGOON.z);
  lagoonWater.layers.set(0);
  group.add(lagoonWater);
  // A ring of basalt stones along the basin's rim — deterministic angles so
  // the shore reads the same every load. A handful of leaning teal sedges at
  // the rim keep it a shoreline, not a floating pond.
  for (let i = 0; i < 7; i++) {
    const az = (i / 7) * Math.PI * 2 + 0.42;
    const sr = 11.9 + (i % 2) * 1.1;
    const sx = LAGOON.x + Math.sin(az) * sr;
    const sz = LAGOON.z + Math.cos(az) * sr;
    const sy = groundHeight(sx, sz);
    const rw = 0.7 + (i % 3) * 0.34;
    let rockG = new THREE.IcosahedronGeometry(rw, 1);
    if (rockG.index) rockG = rockG.toNonIndexed();
    rockG.rotateY(az * 1.7);
    rockG.translate(sx, sy + rw * 0.42, sz);
    pb.add(rockG, mats.rock, { angle: 50 });
  }
  for (let i = 0; i < 6; i++) {
    const az = (i / 6) * Math.PI * 2 + 0.95;
    const sx = LAGOON.x + Math.sin(az) * 10.6;
    const sz = LAGOON.z + Math.cos(az) * 10.6;
    const sy = groundHeight(sx, sz);
    const blades = 3 + (i % 2);
    for (let k = 0; k < blades; k++) {
      const lean = 0.28 + (k % 3) * 0.14;
      const len = 0.55 + (k % 2) * 0.3;
      const gcone = new THREE.ConeGeometry(0.13, len, 5);
      gcone.translate(0, len / 2, 0);
      gcone.rotateZ(lean);
      gcone.rotateY(az + k * 1.9);
      gcone.translate(sx + (k % 2) * 0.22 - 0.11, sy + 0.08, sz + (k % 2) * 0.22 - 0.11);
      pb.add(gcone, mats.plant, { angle: 10 });
    }
  }
  // Keep the player out of the basin — the lagoon is a shallow mirror-still
  // pool, not a walkable corridor.
  blockers.push({ x: LAGOON.x, z: LAGOON.z, r: 13.0 });
  // A shore cup on a basalt outcrop at the approach-side rim of the pool —
  // a leaning stone post and a slim drinking trough facing the water, the
  // surveyor's place to sip. A thin teal rim-veil around the outcrop brightens
  // as the player nears, and the ripple answers across the water on the sip.
  // The dais sits on the approach-side rim — the road is due east of the pool
  // (toward the apron and the outpost), so the surveyor walks up from there
  // and faces the water with the trough at his shoulder.
  const DAIS_DIR = { x: 0.9987, z: -0.0476 }; // ~ unit vector toward the road
  const DAIS = { x: LAGOON.x + DAIS_DIR.x * 15.4, z: LAGOON.z + DAIS_DIR.z * 15.4 };
  const daisAngle = Math.atan2(LAGOON.x - DAIS.x, LAGOON.z - DAIS.z);
  const daisY = groundHeight(DAIS.x, DAIS.z);
  // The outcrop — a squat basalt mound the shore cup stands on, so the post
  // and trough sit on a shelf of ground instead of a floating slab.
  let moundGeo = new THREE.IcosahedronGeometry(1.12, 1);
  if (moundGeo.index) moundGeo = moundGeo.toNonIndexed();
  const moundP = moundGeo.attributes.position;
  for (let i = 0; i < moundP.count; i++) {
    const ny = moundP.getY(i);
    moundP.setY(i, ny * 0.34 + 0.28);
  }
  moundGeo.computeVertexNormals();
  moundGeo.translate(DAIS.x, daisY + 0.18, DAIS.z);
  pb.add(moundGeo, mats.rock, { angle: 50 });
  const daisGroup = new THREE.Group();
  daisGroup.position.set(DAIS.x, daisY + 0.44, DAIS.z);
  daisGroup.rotation.y = daisAngle;
  // The leaning post — a slim basalt upright at the outcrop's crown, leaning
  // gently toward the water, like a well frame left mid-sip.
  const daisPostGeo = new THREE.CylinderGeometry(0.13, 0.19, 1.3, 7);
  daisPostGeo.translate(0, 0.65, 0);
  const daisPost = new THREE.Mesh(daisPostGeo, mats.rock);
  daisPost.position.set(0, 0, 0.38);
  daisPost.rotation.x = 0.085;
  queueInk(daisPost, daisPostGeo, 26);
  daisGroup.add(daisPost);
  // The drinking trough — a slim dark stone basin at the post's top, open to
  // the pool, so the cup reads at a glance. A pale inner lip keeps the trough
  // readable in the dusk.
  const troughGeo = new THREE.BoxGeometry(0.86, 0.28, 0.58);
  troughGeo.translate(0, 0.14, 0);
  const trough = new THREE.Mesh(troughGeo, mats.dark);
  trough.position.set(0, 1.24, 0.50);
  trough.rotation.x = 0.085;
  queueInk(trough, troughGeo, 22);
  daisGroup.add(trough);
  const troughLip = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.05, 0.46), mats.base);
  troughLip.position.set(0, 1.505, 0.50);
  troughLip.rotation.x = 0.085;
  daisGroup.add(troughLip);
  // A thin teal rim-veil hugging the mound at its foot, brightening as the
  // lagoon reads.
  const { mat: daisRimMat } = addRimVeil(daisGroup, {
    light: mats.light, color: 0x8fd8f0, opacity: 0.12, radius: 1.42, tube: 0.045, segments: 40, y: -0.42,
  });
  setLandmarkLayers(daisGroup);
  landmarkParts.push([daisGroup, []]);
  group.add(daisGroup);
  // The ripple emanates from the near rim — the cup's side of the pool — so the
  // wake visibly sweeps across the water toward the far shore.
  const RIM = { x: LAGOON.x + DAIS_DIR.x * 9.9, z: LAGOON.z + DAIS_DIR.z * 9.9 };
  // renderOrder 5 draws the ripple over the water's translucent skin.
  const lagoonPulse = addRingPulse(group, RIM.x, lagoonY, RIM.z, { color: 0xc8f2f8, inner: 0.9, outer: 1.35, segs: 64, lift: 0.32, dur: 2.6, grow: 7.0, opacity: 0.5, renderOrder: 5 });
  // Keep the outcrop and its post clear of the player's approach — the
  // shore cup is a place to sip from, not a walkable corridor.
  blockers.push({ x: DAIS.x, z: DAIS.z, r: 1.35 });
  // The sip marker — just above the trough rim — is what the player aims at.
  const cupX = DAIS.x + Math.sin(daisAngle) * 0.50;
  const cupZ = DAIS.z + Math.cos(daisAngle) * 0.50;
  let lagoonGlow = 0;
  const updateLagoon = (dt, t, shimmer = 0) => {
    lagoonUniforms.uTime.value = t ?? (lagoonUniforms.uTime.value + dt);
    lagoonPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    lagoonGlow = damp(lagoonGlow, target, 2.2, dt);
    daisRimMat.opacity = 0.12 + lagoonGlow * 0.42;
  };
  const pulseLagoon = () => { lagoonPulse.pulse(); };
  const resetLagoon = () => {
    lagoonPulse.reset?.();
    lagoonGlow = 0;
    daisRimMat.opacity = 0.12;
  };
  const resetWindvane = () => { snapT = 0; windPhase = 0; vaneHead.rotation.y = windYaw; windPulse.reset?.(); };

  // --- The Hollow Spire: a broken survey tower on the far western rim — a
  // derelict ruin distinct from the Engineered Signal Ridge (a live waymark)
  // and the Choir Spire (engineered, crystalline). Dark and silent all day:
  // a weathered broken collar, three staggered parapet chunks with a gap like
  // the cavity's maw, and a snapped shaft leaning out of true, with a sliver
  // of frost-cyan glass lying where the tower broke. Not a stored hold at
  // boot — the surveyor rings it once, and then it holds its signal until a
  // fresh expedition disarms it, like the beacon.
  const hollowY = groundHeight(HOLLOW.x, HOLLOW.z);
  pb.cyl(3.05, 3.85, 0.8, 18, mats.base, HOLLOW.x, hollowY + 0.4, HOLLOW.z, { angle: 60 });
  const parapetAngles = [0.45, 2.35, 4.40];
  for (let i = 0; i < parapetAngles.length; i++) {
    const az = parapetAngles[i];
    const px = HOLLOW.x + Math.sin(az) * 2.5;
    const pz = HOLLOW.z + Math.cos(az) * 2.5;
    const ph = 0.85 + (i % 2) * 0.6;
    pb.box(1.45, ph, 0.72, mats.rock, px, hollowY + 0.75 + ph / 2, pz, { rotY: az + 0.38, angle: 40 });
  }
  // The snapped shaft — the broken core of the tower, leaning out of true like
  // a collapsed chimney. A real mesh in a group so it can lean; ink edges so
  // it reads as outlined toon geometry like the other landmarks.
  const hollowShaft = new THREE.Group();
  hollowShaft.position.set(HOLLOW.x, hollowY + 0.72, HOLLOW.z);
  hollowShaft.rotation.z = 0.13;
  hollowShaft.rotation.x = 0.05;
  const hollowShaftMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 1.18, 6.4, 10), mats.rock);
  hollowShaftMesh.position.y = 3.2;
  queueInk(hollowShaftMesh, hollowShaftMesh.geometry, 30);
  hollowShaft.add(hollowShaftMesh);
  // A broken rim band where the shaft snapped — a tilted collar ring with a
  // collapsed notch, so the fracture is visible from the dais.
  const hollowCollar = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.14, 6, 22, Math.PI * 1.62), mats.light);
  hollowCollar.rotation.x = Math.PI / 2;
  hollowCollar.rotation.z = 0.55;
  hollowCollar.position.y = 1.02;
  queueInk(hollowCollar, hollowCollar.geometry, 24);
  hollowShaft.add(hollowCollar);
  setLandmarkLayers(hollowShaft);
  landmarkParts.push([hollowShaft, []]);
  group.add(hollowShaft);
  // The sliver of frost-cyan glass the tower broke on — a thin disc lying
  // against the shaft base, hidden by the broken parapet. It lights with the hold.
  const hollowShardMat = new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.28, depthWrite: false });
  const hollowShard = new THREE.Mesh(new THREE.CircleGeometry(0.78, 20), hollowShardMat);
  hollowShard.rotation.set(-Math.PI / 2 + 0.35, 0, 0.5);
  hollowShard.position.set(HOLLOW.x + 1.15, hollowY + 0.95, HOLLOW.z + 1.02);
  hollowShard.layers.set(1);
  group.add(hollowShard);
  // The broken collar ring at the dais rim — lights with the hold, the
  // landmark's equivalent of the lens's dais ring.
  const hollowDaisMat = mats.light.clone();
  const hollowDais = new THREE.Mesh(new THREE.TorusGeometry(3.28, 0.085, 6, 36), hollowDaisMat);
  hollowDais.rotation.x = Math.PI / 2;
  hollowDais.position.set(HOLLOW.x, hollowY + 0.82, HOLLOW.z);
  hollowDais.visible = false;
  group.add(hollowDais);
  blockers.push({ x: HOLLOW.x, z: HOLLOW.z, r: 3.2 });
  const hollowPulse = addHeldBeamPulse(group, HOLLOW.x, hollowY, HOLLOW.z, {
    ring: { color: 0xa8dcff, inner: 2.2, outer: 2.9, segs: 44, lift: 0.16, dur: 2.2, grow: 5.2, opacity: 0.42 },
    beam: { color: 0xa8dcff, top: 0.4, bottom: 0.85, height: 34, radial: 10, lift: 18.5, fade: 1.4, base: 0.15, flicker: 0.055, flickerHz: 2.3, sway: 0.10, swayHz: 1.8 },
  });

  // The hollow wakes with the hold: the broken collar ring and the glass
  // sliver brighten slowly, like the lens, so the ruin reads as lit from the
  // dais even when the beam is faint.
  let hollowGlow = 0;
  const updateHollow = (dt) => {
    hollowPulse.update(dt);
    const target = hollowPulse.isHeld() ? 1 : 0;
    hollowGlow = damp(hollowGlow, target, 1.8, dt);
    hollowDais.visible = hollowGlow > 0.01;
    hollowDaisMat.color.setHex(0x9fdcff).lerp(HOLLOW_DAIS_LIT, hollowGlow * 0.55);
    hollowShardMat.opacity = 0.28 + hollowGlow * 0.55;
  };
  const pulseHollow = () => { hollowPulse.pulse(); };
  const resetHollow = () => { hollowPulse.reset?.(); hollowGlow = 0; hollowDais.visible = false; hollowShardMat.opacity = 0.28; hollowDaisMat.color.setHex(0x9fdcff); };

  // --- The Driftstones: a ring of nine standing basalt stones on a flat dais in
  // the western plains, reading the dust drift between the Stillwater Lagoon and
  // the Hollow Spire. Distinct from the Lagoon (a wet mirror), the Hollow Spire
  // (a broken ruin) and every engineered landmark — this is not armed, not a
  // hold, not scan-able: the stones shimmer faintly as the player comes near and
  // ring once on interaction, like the Windvane's logged reading but wider.
  // A derived landmark — never stored, never reset by the player.
  const driftY = groundHeight(DRIFT.x, DRIFT.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the ring reads as sitting on the plains.
  pb.cyl(8.2, 8.8, 0.22, 28, mats.base, DRIFT.x, driftY + 0.06, DRIFT.z, { angle: 60 });
  const driftGroup = new THREE.Group();
  driftGroup.position.set(DRIFT.x, driftY + 0.17, DRIFT.z);
  // Stones: nine tapered basalt pillars on the rim, varied heights and slight
  // tilts so they read as wind-worn masonwork rather than a fence.
  const driftStoneMats = [];
  for (let i = 0; i < 9; i++) {
    const az = (i / 9) * Math.PI * 2 + 0.28;
    const h = r.range(2.2, 4.5);
    const rb = r.range(0.58, 0.88);
    const rt = rb * r.range(0.55, 0.72);
    const g = new THREE.CylinderGeometry(rt, rb, h, 7);
    g.translate(0, h / 2, 0);
    const mat = mats.rock.clone();
    mat.color.offsetHSL(r.range(-0.02, 0.02), r.range(-0.04, 0.04), r.range(-0.05, 0.05));
    const stone = new THREE.Mesh(g, mat);
    stone.rotation.y = az;
    stone.rotation.z = r.range(-0.05, 0.05);
    stone.position.set(Math.sin(az) * 6.2, 0, Math.cos(az) * 6.2);
    queueInk(stone, g, 28);
    driftGroup.add(stone);
    driftStoneMats.push(mat);
    // Keep the stones off the player's way on their own small footprints.
    blockers.push({ x: DRIFT.x + Math.sin(az) * 6.2, z: DRIFT.z + Math.cos(az) * 6.2, r: 0.95 });
  }
  // The hearth stone at the centre — a single taller pillar that catches the
  // light — plus a lavender collar ring at its foot that brightens with the
  // circle's shimmer.
  const driftHearth = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.35, 5.0, 8), mats.rock.clone());
  driftHearth.geometry.translate(0, 2.5, 0);
  driftHearth.material.color.offsetHSL(0.0, 0.02, -0.02);
  queueInk(driftHearth, driftHearth.geometry, 28);
  driftGroup.add(driftHearth);
  const driftCollarMat = mats.light.clone();
  const driftCollar = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.09, 6, 24), driftCollarMat);
  driftCollar.rotation.x = Math.PI / 2;
  driftCollar.position.y = 0.28;
  driftGroup.add(driftCollar);
  // Frost-vein band on the rim dais — a thin lavender torus that brightens as
  // the circle reads the drift, not a waymark.
  const { mat: driftRimMat } = addRimVeil(driftGroup, {
    light: mats.light, opacity: 0.14, radius: 8.35, tube: 0.075, segments: 52, y: 0.02,
  });
  setLandmarkLayers(driftGroup);
  landmarkParts.push([driftGroup, []]);
  group.add(driftGroup);
  blockers.push({ x: DRIFT.x, z: DRIFT.z, r: 1.7 });
  const driftPulse = addRingPulse(group, DRIFT.x, driftY, DRIFT.z, { color: 0xd6bcff, inner: 1.7, outer: 2.25, segs: 52, lift: 0.26, dur: 2.2, grow: 5.6, opacity: 0.36 });

  // The circle reads the drift: a quiet shimmer creeps through the dais rim,
  // the hearth collar and the stones as the player nears — derived, never
  // stored — and the one-shot ring ripples across the floor on a ring.
  let driftGlow = 0;
  const updateDrift = (dt, shimmer = 0) => {
    driftPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    driftGlow = damp(driftGlow, target, 2.2, dt);
    driftRimMat.opacity = 0.14 + driftGlow * 0.46;
    driftCollarMat.color.setHex(0xd6bcff).lerp(WHITE, driftGlow * 0.5);
    for (const mat of driftStoneMats) {
      mat.emissive.setHex(0x8b6fd8).multiplyScalar(driftGlow * 0.32);
    }
    driftHearth.material.emissive.setHex(0x8b6fd8).multiplyScalar(driftGlow * 0.42);
  };
  const pulseDrift = () => { driftPulse.pulse(); };
  const resetDrift = () => { driftPulse.reset?.(); driftGlow = 0; driftRimMat.opacity = 0.14; driftCollarMat.color.setHex(0xd6bcff); for (let i = 0; i < driftStoneMats.length; i++) driftStoneMats[i].emissive?.setHex(0x000000); driftHearth.material.emissive?.setHex(0x000000); };

  // --- The Dusk Gate: a standing-stone waymark on the far western plains,
  // past the Driftstones and the Hollow Spire — a lintel spanning two
  // tapered pillars, like a waymark the fleet used to pass along the west
  // approach. Not armed, not a stored hold, not scan-able: the gate reads the
  // dusk (derived from the air) — it shimmers as the player nears and rings
  // once on interaction, like the Driftstones but wider and warmer, and the
  // surveyor passes through the opening on the way to the ruin.
  const gateY = groundHeight(GATE.x, GATE.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the gate reads as sitting on the
  // plains rather than floating on top of the terrain.
  pb.cyl(6.4, 7.0, 0.22, 26, mats.base, GATE.x, gateY + 0.06, GATE.z, { angle: 60 });
  const gateGroup = new THREE.Group();
  gateGroup.position.set(GATE.x, gateY + 0.17, GATE.z);
  // The two pillars — tapered masonry with ink edges, one either side of an
  // open way. A warm emissive crawl from the base up catches the shimmer.
  const gatePillarMats = [];
  const gatePillarGeo = new THREE.CylinderGeometry(0.78, 1.16, 4.9, 6);
  gatePillarGeo.translate(0, 2.45, 0);
  for (const side of [-1, 1]) {
    const mat = mats.rock.clone();
    mat.color.offsetHSL(r.range(-0.02, 0.02), r.range(-0.03, 0.03), r.range(-0.04, 0.04));
    const pillar = new THREE.Mesh(gatePillarGeo, mat);
    pillar.rotation.y = side * 0.12;
    pillar.position.set(0, 0, side * 2.35);
    queueInk(pillar, gatePillarGeo, 28);
    gateGroup.add(pillar);
    gatePillarMats.push(mat);
    // Keep each pillar's own footprint clear of the player's way through.
    blockers.push({ x: GATE.x, z: GATE.z + side * 2.35, r: 0.92 });
  }
  // The lintel — a single wide beam capping the two pillars, with a small
  // keystone proud at the centre, like a masonry arch. The way passes along
  // the x-axis; the lintel spans the pillars across z. No blocker: it sits
  // well above the player's head.
  const gateLintel = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.15, 6.6), mats.rock.clone());
  gateLintel.geometry.translate(0, 4.9 + 0.575, 0);
  gateLintel.material.color.offsetHSL(0.0, 0.02, -0.03);
  queueInk(gateLintel, gateLintel.geometry, 26);
  gateGroup.add(gateLintel);
  const gateKeystone = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.45, 1.05), mats.rock.clone());
  gateKeystone.geometry.translate(0, 4.9 + 0.575, 0);
  gateKeystone.material.color.offsetHSL(0.0, 0.03, -0.05);
  queueInk(gateKeystone, gateKeystone.geometry, 26);
  gateGroup.add(gateKeystone);
  // A thin warm collar ring at the dais rim, brightening with the shimmer.
  const gateCollarMat = mats.light.clone();
  const gateCollar = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.08, 6, 48), gateCollarMat);
  gateCollar.rotation.x = Math.PI / 2;
  gateCollar.position.y = 0.14;
  gateGroup.add(gateCollar);
  // A warm veil of dais rim — a faint amber torus that brightens as the gate
  // reads the dusk, the landmark's equivalent of the driftstones' frost band.
  const { mat: gateRimMat } = addRimVeil(gateGroup, {
    light: mats.light, opacity: 0.12, radius: 6.5, tube: 0.065, segments: 52, y: 0.06,
  });
  setLandmarkLayers(gateGroup);
  landmarkParts.push([gateGroup, []]);
  group.add(gateGroup);
  const gatePulse = addRingPulse(group, GATE.x, gateY, GATE.z, { color: 0xffc478, inner: 1.9, outer: 2.5, segs: 52, lift: 0.28, dur: 2.3, grow: 5.4, opacity: 0.40 });

  // The gate reads the dusk: a quiet shimmer creeps through the pillars, the
  // keystone, the collar and the dais rim as the player nears — derived,
  // never stored — and the one-shot ring ripples across the floor on a ring.
  let gateGlow = 0;
  const updateGate = (dt, shimmer = 0) => {
    gatePulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    gateGlow = damp(gateGlow, target, 2.2, dt);
    gateRimMat.opacity = 0.12 + gateGlow * 0.42;
    gateCollarMat.color.setHex(0xffc478).lerp(WHITE, gateGlow * 0.5);
    for (const mat of gatePillarMats) {
      mat.emissive.setHex(0xa0661f).multiplyScalar(gateGlow * 0.46);
    }
    gateLintel.material.emissive.setHex(0xa0661f).multiplyScalar(gateGlow * 0.40);
    gateKeystone.material.emissive.setHex(0xa0661f).multiplyScalar(gateGlow * 0.46);
  };
  const pulseGate = () => { gatePulse.pulse(); };
  const resetGate = () => { gatePulse.reset?.(); gateGlow = 0; gateRimMat.opacity = 0.12; gateCollarMat.color.setHex(0xffc478); for (let i = 0; i < gatePillarMats.length; i++) gatePillarMats[i].emissive?.setHex(0x000000); gateLintel.material.emissive?.setHex(0x000000); gateKeystone.material.emissive?.setHex(0x000000); };

  // --- The Wayside Shelter: a lean-to roadside rest on the eastern shoulder of
  // the road between the Signal Ridge beacon and the Choir Spire — a canvas roof
  // on timber posts over a stone basin, a stack of surveyor's crates and a warm
  // lantern, a derived, never-armed landmark: the lantern breathes warm as the
  // player nears and the rest logs itself once, never stored, never reset.
  // Distinct from the beacon (a live spire), the Lens (an instrument) and the
  // Choir Spire (a crystal): a small lived-in rest a surveyor would use on the
  // long middle stretch of the road.
  const shelterY = groundHeight(SHELTER.x, SHELTER.z);
  // Face the open side toward the road — the middle stretch of the beacon-to-camp
  // road — so the lantern catches the same approach a surveyor would walk up.
  const shelterAngle = Math.atan2(67.5 - SHELTER.x, -137.5 - SHELTER.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the rest reads as sitting on the
  // plains rather than floating on top of the terrain.
  pb.cyl(4.8, 5.3, 0.22, 24, mats.base, SHELTER.x, shelterY + 0.06, SHELTER.z, { angle: 60 });
  const shelterGroup = new THREE.Group();
  shelterGroup.position.set(SHELTER.x, shelterY + 0.17, SHELTER.z);
  shelterGroup.rotation.y = shelterAngle;
  // Timber posts — four leaning uprights, the front pair tilted outward toward
  // the road and the back pair raked gently back, like a canvas lean-to that
  // has been up on the road long enough to be settled in.
  const shelterPostGeo = new THREE.CylinderGeometry(0.14, 0.19, 2.75, 7);
  shelterPostGeo.translate(0, 1.375, 0);
  const shelterPosts = [];
  for (const [lx, lz, front] of [[-1.55, 1.05, true], [1.55, 1.05, true], [-1.55, -1.05, false], [1.55, -1.05, false]]) {
    const post = new THREE.Mesh(shelterPostGeo, mats.woodLam);
    post.position.set(lx, 0, lz);
    post.rotation.x = front ? 0.10 : -0.06;
    queueInk(post, shelterPostGeo, 28);
    shelterGroup.add(post);
    shelterPosts.push(post);
  }
  // The canvas roof — a single sloped slab with a proud ridge, so the shelter
  // reads as a small dry rest under a low shade, not a structure. No blocker:
  // it sits well above the player's head.
  const shelterRoof = new THREE.Mesh(new THREE.BoxGeometry(3.75, 0.12, 2.75), mats.hull.clone());
  shelterRoof.geometry.translate(0, 2.52, 0);
  shelterRoof.material.color.offsetHSL(0.03, 0.06, -0.16);
  shelterRoof.rotation.x = 0.10;
  queueInk(shelterRoof, shelterRoof.geometry, 24);
  shelterGroup.add(shelterRoof);
  // The crate stack — the surveyor's own message left behind, two boxes
  // leaning at different angles on the back-right corner.
  const crate1 = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.74, 0.74), mats.rust);
  crate1.position.set(1.05, 0.37, -0.45);
  crate1.rotation.y = 0.28;
  queueInk(crate1, crate1.geometry, 24);
  shelterGroup.add(crate1);
  const crate2 = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.55, 0.56), mats.hullDark);
  crate2.position.set(1.02, 1.015, -0.42);
  crate2.rotation.y = 0.62;
  queueInk(crate2, crate2.geometry, 24);
  shelterGroup.add(crate2);
  // The stone basin — a cool bowl on the back-left corner, the rest's
  // hearth-less counterpart to the lagoon's still water.
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.5, 0.6, 9), mats.rock);
  basin.position.set(-1.05, 0.30, -0.55);
  shelterGroup.add(basin);
  const basinRim = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.07, 6, 20), mats.base);
  basinRim.rotation.x = Math.PI / 2;
  basinRim.position.set(-1.05, 0.62, -0.55);
  shelterGroup.add(basinRim);
  // The lantern — a slim post with a warm glass cube, the shelter's one
  // light. It always glows a touch (a resting lamp) and brightens with the
  // shimmer as the surveyor nears: derived, never stored.
  const lanternPostMat = mats.frame;
  const lanternPost = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.11, 2.15, 7), lanternPostMat);
  lanternPost.position.set(-1.30, 1.075, 2.18);
  queueInk(lanternPost, lanternPost.geometry, 28);
  shelterGroup.add(lanternPost);
  const lanternMat = mats.base.clone();
  lanternMat.color.setHex(0xffdfae);
  lanternMat.emissive.setHex(0xffa14d).multiplyScalar(0.42);
  const lanternGlass = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.30, 0.30), lanternMat);
  lanternGlass.position.set(-1.30, 2.26, 2.18);
  const lanternCap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.07, 0.38), mats.frame);
  lanternCap.position.set(-1.30, 2.45, 2.18);
  shelterGroup.add(lanternGlass, lanternCap);
  // A honey rim-veil at the dais edge, brightening as the rest shimmers.
  const { mat: shelterRimMat } = addRimVeil(shelterGroup, {
    light: mats.light, opacity: 0.12, radius: 4.95, tube: 0.06, segments: 44, y: 0.08,
  });
  setLandmarkLayers(shelterGroup);
  landmarkParts.push([shelterGroup, []]);
  group.add(shelterGroup);
  const shelterPulse = addRingPulse(group, SHELTER.x, shelterY, SHELTER.z, { color: 0xffd166, inner: 1.55, outer: 2.05, segs: 52, lift: 0.24, dur: 2.4, grow: 5.0, opacity: 0.38 });
  // Keep each solid footprint clear of the player's approach — the lean-to
  // opens toward the road and the way is left walkable.
  const shelterLocal = (lx, lz) => ({ x: SHELTER.x + lx * Math.cos(shelterAngle) + lz * Math.sin(shelterAngle), z: SHELTER.z - lx * Math.sin(shelterAngle) + lz * Math.cos(shelterAngle) });
  blockers.push({ x: shelterLocal(-1.55, 1.05).x, z: shelterLocal(-1.55, 1.05).z, r: 0.45 });
  blockers.push({ x: shelterLocal(1.55, 1.05).x, z: shelterLocal(1.55, 1.05).z, r: 0.45 });
  blockers.push({ x: shelterLocal(-1.55, -1.05).x, z: shelterLocal(-1.55, -1.05).z, r: 0.45 });
  blockers.push({ x: shelterLocal(1.55, -1.05).x, z: shelterLocal(1.55, -1.05).z, r: 0.45 });
  blockers.push({ x: shelterLocal(1.05, -0.45).x, z: shelterLocal(1.05, -0.45).z, r: 0.9 });
  blockers.push({ x: shelterLocal(-1.05, -0.55).x, z: shelterLocal(-1.05, -0.55).z, r: 0.75 });
  blockers.push({ x: shelterLocal(-1.30, 2.18).x, z: shelterLocal(-1.30, 2.18).z, r: 0.34 });

  // The rest reads the road: a quiet shimmer creeps through the lantern and
  // the dais rim as the player nears — derived, never stored — and the one-shot
  // ring ripples across the floor on a rest.
  let shelterGlow = 0;
  const updateShelter = (dt, shimmer = 0) => {
    shelterPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    shelterGlow = damp(shelterGlow, target, 2.2, dt);
    shelterRimMat.opacity = 0.12 + shelterGlow * 0.40;
    lanternMat.emissive.setHex(0xffa14d).multiplyScalar(0.42 + shelterGlow * 0.85);
  };
  const pulseShelter = () => { shelterPulse.pulse(); };
  const resetShelter = () => {
    shelterPulse.reset?.();
    shelterGlow = 0;
    shelterRimMat.opacity = 0.12;
    lanternMat.emissive.setHex(0xffa14d).multiplyScalar(0.42);
  };

  // --- The Dry Well: a stone-lined surveyor's well in the lee of Mining Camp 04 —
  // a small dais, an open-mouth stone shaft with a rope and a bucket hung over
  // it, a leaning timber post with a pulley beam, and a cool teal rim veil. A
  // derived landmark, like the Wayside Shelter and the Driftstones: the well
  // breathes cold as the player nears — a quiet shimmer through the dais rim —
  // never stored, never reset. Distinct from the beacon (a live spire), the
  // Shelter (a warm lamp) and the Gate (a waymark): a cold, dry water source —
  // the camp's own forgotten well.
  const wellY = groundHeight(WELL.x, WELL.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the well sits on the plains rather
  // than floating on top of the terrain.
  pb.cyl(4.1, 4.55, 0.22, 24, mats.base, WELL.x, wellY + 0.06, WELL.z, { angle: 60 });
  const wellGroup = new THREE.Group();
  wellGroup.position.set(WELL.x, wellY + 0.15, WELL.z);
  // The shaft — a stone-lined cylinder open at the top, so the player can
  // look down the dark mouth and see the bucket hanging inside. A dark floor
  // disc sits near the bottom rim: a shallow well that has gone dry.
  const shaftGeo = new THREE.CylinderGeometry(1.42, 1.58, 1.35, 12, 1, true);
  shaftGeo.translate(0, 0.675, 0);
  const shaft = new THREE.Mesh(shaftGeo, mats.rock);
  queueInk(shaft, shaftGeo, 26);
  wellGroup.add(shaft);
  const mouth = new THREE.Mesh(
    new THREE.CircleGeometry(1.34, 20),
    new THREE.MeshBasicMaterial({ color: 0x151021 })
  );
  mouth.rotation.x = -Math.PI / 2;
  mouth.position.y = 0.25;
  wellGroup.add(mouth);
  // The stone rim — a proud torus at the shaft's lip, the well's one proud
  // edge. A slim ring of pale stone, not a collar.
  const wellRim = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.17, 6, 22), mats.base);
  wellRim.rotation.x = Math.PI / 2;
  wellRim.position.y = 1.38;
  queueInk(wellRim, wellRim.geometry, 18);
  wellGroup.add(wellRim);
  // The leaning post — a slim timber upright directly behind the shaft, with a
  // pulley beam running out over it, like a well frame from the old survey
  // camp. The rope and bucket hang at the beam's far end.
  const wellPostGeo = new THREE.CylinderGeometry(0.10, 0.15, 3.45, 7);
  wellPostGeo.translate(0, 1.725, 0);
  const wellPost = new THREE.Mesh(wellPostGeo, mats.woodLam);
  wellPost.position.set(0, 0, -1.85);
  wellPost.rotation.x = 0.07;
  queueInk(wellPost, wellPostGeo, 26);
  wellGroup.add(wellPost);
  const wellBeam = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 2.3), mats.frame);
  wellBeam.geometry.translate(0, 0, 1.15);
  wellBeam.position.set(0, 3.28, -1.85);
  queueInk(wellBeam, wellBeam.geometry, 24);
  wellGroup.add(wellBeam);
  // The pulley — a slim disc at the beam's far end, its axis across the beam
  // so the wheel rolls in the plane of the rope — the well's one detail.
  const pulley = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.09, 10), mats.frame);
  pulley.rotation.z = Math.PI / 2;
  pulley.position.set(0, 3.22, 0.30);
  wellGroup.add(pulley);
  // The rope — a slim dark strand from the pulley down into the shaft.
  const wellRope = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 2.29, 5), mats.frame);
  wellRope.position.set(0, 2.075, 0.30);
  wellGroup.add(wellRope);
  // The bucket — a slim dark can at the rope's end, hanging over the mouth.
  const wellBucket = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.21, 0.42, 9), mats.rust);
  wellBucket.position.set(0, 0.72, 0.30);
  queueInk(wellBucket, wellBucket.geometry, 22);
  wellGroup.add(wellBucket);
  // A cool teal rim-veil at the dais edge, brightening as the well breathes.
  const { mat: wellRimVeilMat } = addRimVeil(wellGroup, {
    light: mats.light, color: 0x6fe3d0, opacity: 0.12, radius: 4.45, tube: 0.06, segments: 44, y: 0.1,
  });
  setLandmarkLayers(wellGroup);
  landmarkParts.push([wellGroup, []]);
  group.add(wellGroup);
  const wellPulse = addRingPulse(group, WELL.x, wellY, WELL.z, { color: 0x6fe3d0, inner: 1.65, outer: 2.15, segs: 52, lift: 0.24, dur: 2.2, grow: 4.4, opacity: 0.36 });
  // Keep the shaft and the post clear of the player's approach — the well is
  // a cold dry place to look into, not a walkable corridor.
  blockers.push({ x: WELL.x, z: WELL.z, r: 1.55 });
  blockers.push({ x: WELL.x, z: WELL.z - 1.85, r: 0.36 });

  // The well breathes cold as the player nears — a quiet shimmer through the
  // dais rim, derived, never stored — and the one-shot ring ripples across
  // the dais on a look.
  let wellGlow = 0;
  const updateWell = (dt, shimmer = 0) => {
    wellPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    wellGlow = damp(wellGlow, target, 2.2, dt);
    wellRimVeilMat.opacity = 0.12 + wellGlow * 0.42;
  };
  const pulseWell = () => { wellPulse.pulse(); };
  const resetWell = () => {
    wellPulse.reset?.();
    wellGlow = 0;
    wellRimVeilMat.opacity = 0.12;
  };

  // --- The Pale Crag: a leaning pale slab of rock on the eastern shoulder of the
  // road between the Choir Spire and Mining Camp 04 — a soft rose shimmer
  // through the dais rim as the player nears, a thin quartz seam glowing through
  // the stone, a derived, never-armed landmark like the Wayside Shelter and the
  // Dry Well. Distinct from the beacon (a live spire), the Choir Spire (a crystal
  // fan) and the Dry Well (a cold shaft): a single pale cliff face with a glassy
  // seam, the frontier's own geology — a quiet landmark that reads the dust wind.
  const cragY = groundHeight(CRAG.x, CRAG.z);
  // Face the slab toward the road so the quartz seam catches the same approach
  // a surveyor would walk up the road.
  const cragAngle = Math.atan2(120 - CRAG.x, -222 - CRAG.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the crag sits on the plains rather
  // than floating on top of the terrain.
  pb.cyl(3.6, 4.0, 0.22, 24, mats.base, CRAG.x, cragY + 0.06, CRAG.z, { angle: 60 });
  const cragGroup = new THREE.Group();
  cragGroup.position.set(CRAG.x, cragY + 0.15, CRAG.z);
  cragGroup.rotation.y = cragAngle;
  // The slab — a tall, slim pale rock face, raked a touch toward the road so it
  // reads as a leaning cliff, not a pillar. The pale tone is deliberately a
  // dust-rose, distinct from the basalt caps of every other landmark.
  const cragGeo = new THREE.BoxGeometry(2.9, 7.2, 1.35);
  cragGeo.translate(0, 3.6, 0);
  const cragSlab = new THREE.Mesh(cragGeo, mats.base.clone());
  cragSlab.material.color.setHex(0xe9d8c4);
  cragSlab.rotation.z = 0.07;
  cragSlab.rotation.x = 0.04;
  queueInk(cragSlab, cragGeo, 24);
  cragGroup.add(cragSlab);
  // A second, smaller shoulder slab leaning off the base — a rough ridge line,
  // not a slab, so the crag reads as a rock face rather than a tower.
  const cragShoulderGeo = new THREE.BoxGeometry(2.1, 3.4, 1.1);
  cragShoulderGeo.translate(0, 1.7, 0);
  const cragShoulder = new THREE.Mesh(cragShoulderGeo, mats.base.clone());
  cragShoulder.material.color.setHex(0xdcc9b2);
  cragShoulder.position.set(-1.55, 0, 0.62);
  cragShoulder.rotation.z = -0.14;
  cragShoulder.rotation.y = 0.35;
  cragGroup.add(cragShoulder);
  // The quartz vein — a slim emissive seam running the height of the slab's
  // front face, glowing soft rose as the player nears. Distinct from the
  // well's teal and the shelter's honey: a glassy pale rose that catches the
  // dusk. It is the one light the crag holds, never an armed beam.
  const quartzMat = mats.base.clone();
  quartzMat.color.setHex(0xffd9e8);
  quartzMat.emissive.setHex(0xff9fc4).multiplyScalar(0.30);
  const quartz = new THREE.Mesh(new THREE.BoxGeometry(0.30, 6.6, 0.10), quartzMat);
  quartz.geometry.translate(0, 3.3, 0);
  quartz.position.set(0.95, 0, 0.72);
  quartz.rotation.z = 0.07;
  quartz.rotation.x = 0.04;
  cragGroup.add(quartz);
  // A thin rose rim-veil at the dais edge, brightening as the crag shimmers.
  const { mat: cragRimMat } = addRimVeil(cragGroup, {
    light: mats.light, color: 0xffd0e0, opacity: 0.12, radius: 4.05, tube: 0.06, segments: 44, y: 0.08,
  });
  setLandmarkLayers(cragGroup);
  landmarkParts.push([cragGroup, []]);
  group.add(cragGroup);
  const cragPulse = addRingPulse(group, CRAG.x, cragY, CRAG.z, { color: 0xffd0e0, inner: 1.75, outer: 2.25, segs: 52, lift: 0.24, dur: 2.3, grow: 4.8, opacity: 0.40 });
  // Keep the slab and the shoulder clear of the player's approach — the crag is
  // a quiet place to look at, not a walkable corridor.
  blockers.push({ x: CRAG.x, z: CRAG.z, r: 1.9 });

  // The crag reads the dust wind: a soft shimmer creeps through the quartz
  // seam and the rim veil as the player nears — derived, never stored — and the
  // one-shot ring ripples across the dais on a read.
  let cragGlow = 0;
  const updateCrag = (dt, shimmer = 0) => {
    cragPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    cragGlow = damp(cragGlow, target, 2.2, dt);
    cragRimMat.opacity = 0.12 + cragGlow * 0.40;
    quartzMat.emissive.setHex(0xff9fc4).multiplyScalar(0.30 + cragGlow * 0.85);
  };
  const pulseCrag = () => { cragPulse.pulse(); };
  const resetCrag = () => {
    cragPulse.reset?.();
    cragGlow = 0;
    cragRimMat.opacity = 0.12;
    quartzMat.emissive.setHex(0xff9fc4).multiplyScalar(0.30);
  };

  // --- The Amber Cairn: a leaning stack of flat basalt slabs on the eastern
  // shoulder of the road between the Pale Crag and Mining Camp 04 — a small
  // observatory marker with an amber-glass seam climbing its spine. A derived,
  // never-armed landmark: the seam breathes with proximity and the survey logs
  // the read once, never stored, never reset. Distinct from the Shelter (a warm
  // lamp), the Dry Well (a cold shaft) and the Pale Crag (a pale slab with a
  // rose seam): a flat cairn of stacked slabs with a single thin amber light,
  // the road's own landmark.
  const cairnY = groundHeight(CAIRN.x, CAIRN.z);
  // Face the seam toward the road so the amber light catches the same approach
  // a surveyor would walk up the road.
  const cairnAngle = Math.atan2(130 - CAIRN.x, -236 - CAIRN.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the cairn sits on the plains rather
  // than floating on top of the terrain.
  pb.cyl(3.3, 3.7, 0.22, 22, mats.base, CAIRN.x, cairnY + 0.06, CAIRN.z, { angle: 60 });
  const cairnGroup = new THREE.Group();
  cairnGroup.position.set(CAIRN.x, cairnY + 0.15, CAIRN.z);
  cairnGroup.rotation.y = cairnAngle;
  // A stack of five flat basalt slabs, each smaller and raked a touch off the
  // last, so the cairn leans and reads as stonework, not a pillar. The basalt
  // tone is deliberately darker than the crag's pale slab — the cairn is a
  // dark landmark with one warm light, not a light one.
  const cairnSlabs = [];
  const cairnSeamMat = mats.base.clone();
  cairnSeamMat.color.setHex(0xffd9a0);
  cairnSeamMat.emissive.setHex(0xffa040).multiplyScalar(0.24);
  const cairnSlabDefs = [
    { w: 3.1, d: 2.3, h: 0.72, drop: -0.06, rotY: 0.06 },
    { w: 2.6, d: 1.9, h: 0.68, drop: 0.05, rotY: -0.14 },
    { w: 2.1, d: 1.55, h: 0.64, drop: -0.04, rotY: 0.22 },
    { w: 1.7, d: 1.25, h: 0.60, drop: 0.07, rotY: -0.19 },
    { w: 1.3, d: 0.98, h: 0.56, drop: -0.05, rotY: 0.13 },
  ];
  let cairnRimY = 0;
  for (let i = 0; i < cairnSlabDefs.length; i++) {
    const def = cairnSlabDefs[i];
    const slabGeo = new THREE.BoxGeometry(def.w, def.h, def.d);
    slabGeo.translate(0, def.h / 2, 0);
    const slabMat = mats.base.clone();
    slabMat.color.setHex(i % 2 ? 0x55486b : 0x4b4159);
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.position.set(def.drop, cairnRimY, 0);
    slab.rotation.y = def.rotY;
    queueInk(slab, slabGeo, 24);
    // The amber seam — a slim emissive glass line running the front face of
    // every slab at the same lateral offset, so one continuous glass spine
    // climbs the stack. Distinct from the well's teal and the crag's rose: a
    // cairn catching the last light of the plains, not a lit waymark.
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.26, def.h, 0.10), cairnSeamMat);
    seam.geometry.translate(0, def.h / 2, 0);
    seam.position.set(0.12, cairnRimY, def.d / 2 + 0.05);
    seam.rotation.y = def.rotY;
    cairnGroup.add(seam);
    cairnGroup.add(slab);
    cairnSlabs.push(slab);
    cairnRimY += def.h + 0.04;
  }
  // A thin amber rim-veil at the dais edge, brightening as the cairn shimmers.
  const { mat: cairnRimMat } = addRimVeil(cairnGroup, {
    light: mats.light, color: 0xffd9a0, opacity: 0.12, radius: 3.85, tube: 0.06, segments: 44, y: 0.08,
  });
  setLandmarkLayers(cairnGroup);
  landmarkParts.push([cairnGroup, []]);
  group.add(cairnGroup);
  const cairnPulse = addRingPulse(group, CAIRN.x, cairnY, CAIRN.z, { color: 0xffc46e, inner: 1.7, outer: 2.2, segs: 52, lift: 0.24, dur: 2.5, grow: 5.2, opacity: 0.38 });
  // Keep the slabs and the seam clear of the player's approach — the cairn is
  // a quiet place to look at, not a walkable corridor.
  blockers.push({ x: CAIRN.x, z: CAIRN.z, r: 1.8 });

  // The cairn reads the road: a soft shimmer creeps through the amber seam and
  // the rim veil as the player nears — derived, never stored — and the one-shot
  // ring ripples across the dais on a read.
  let cairnGlow = 0;
  const updateCairn = (dt, shimmer = 0) => {
    cairnPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    cairnGlow = damp(cairnGlow, target, 2.2, dt);
    cairnRimMat.opacity = 0.12 + cairnGlow * 0.42;
    cairnSeamMat.emissive.setHex(0xffa040).multiplyScalar(0.24 + cairnGlow * 0.70);
  };
  const pulseCairn = () => { cairnPulse.pulse(); };
  const resetCairn = () => {
    cairnPulse.reset?.();
    cairnGlow = 0;
    cairnRimMat.opacity = 0.12;
    cairnSeamMat.emissive.setHex(0xffa040).multiplyScalar(0.24);
  };

  // --- The Gale Horn: a weather-worn standing horn on the far western plains,
  // between the Driftstones and the Hollow Spire — the one landmark that
  // blows the wind itself. A slender post carries a flared trumpet bell aimed
  // down-wind (the same drift the vane reads); the lip breathes warm as the
  // player nears and the survey logs the ring once. Derived, never stored:
  // the one-shot pulse is a gust, the swell rides the Serath wind drift for a
  // beat, and a fresh expedition drops only the pulse and the glow. Distinct
  // from the vane (a ridge instrument that reads the wind), the driftstones
  // (nine stones reading the circle) and the gate (a waymark): a single
  // standing horn that sends the gale out across the plains — the frontier's
  // own weather, summoned by the surveyor.
  const hornY = groundHeight(HORN.x, HORN.z);
  // The gale blows toward the dust drift's own line — (+x, -z), from the
  // western rim toward the camp — so the bell aims down-wind, like a horn
  // fired at the drift's own bearing rather than at the player.
  const hornYaw = Math.atan2(0.68, -0.73);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the horn sits on the plains rather
  // than floating on top of the terrain.
  pb.cyl(2.7, 3.1, 0.22, 24, mats.base, HORN.x, hornY + 0.06, HORN.z, { angle: 60 });
  const hornGroup = new THREE.Group();
  hornGroup.position.set(HORN.x, hornY + 0.15, HORN.z);
  hornGroup.rotation.y = hornYaw;
  // The post — a slender weathered shaft leaning a touch off true, the
  // horn's own weathered core, not a pillar.
  const hornPost = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.48, 6.4, 10), mats.frame);
  hornPost.position.set(0, 3.2, 0);
  hornPost.rotation.z = 0.045;
  hornPost.rotation.x = 0.02;
  queueInk(hornPost, hornPost.geometry, 18);
  hornGroup.add(hornPost);
  // The collar — a slim proud ring where the post meets the bell, dark like
  // every other landmark collar, not a lit band.
  const hornCollar = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.10, 6, 18), mats.base);
  hornCollar.rotation.x = Math.PI / 2;
  hornCollar.position.set(0, 6.45, 0);
  hornGroup.add(hornCollar);
  // The bell — an open flared trumpet thrust out of the post's top, aimed
  // down-wind. The apex (mouthpiece) sits close to the post; the wide mouth
  // faces downstream and the lip ring catches the dusk.
  const hornBell = new THREE.Mesh(new THREE.ConeGeometry(2.0, 2.6, 20, 1, true), mats.base.clone());
  hornBell.material.color.setHex(0x6a5c7e);
  hornBell.material.side = THREE.DoubleSide;
  hornBell.rotation.x = -Math.PI / 2;
  hornBell.position.set(0, 6.7, 1.45);
  hornGroup.add(hornBell);
  queueInk(hornBell, hornBell.geometry, 18);
  // The lip — a slim emissive ring at the bell's wide mouth, the one light
  // the horn holds: a pale amber that brightens as the surveyor nears and
  // flares the moment the horn rings. Distinct from the quartz (a rose seam),
  // the seam (an amber glass line) and the lantern (a warm honey): a held,
  // sunlit lip.
  const hornLipMat = mats.base.clone();
  hornLipMat.color.setHex(0xffd9a0);
  hornLipMat.emissive.setHex(0xffc46e).multiplyScalar(0.32);
  const hornLip = new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.14, 8, 32), hornLipMat);
  hornLip.position.set(0, 6.7, 2.75);
  hornGroup.add(hornLip);
  // A thin mint rim-veil at the dais edge, brightening as the horn shimmers.
  const { mat: hornRimMat } = addRimVeil(hornGroup, {
    light: mats.light, color: 0xa9e8d0, opacity: 0.12, radius: 3.05, tube: 0.06, segments: 52, y: 0.08,
  });
  setLandmarkLayers(hornGroup);
  landmarkParts.push([hornGroup, []]);
  group.add(hornGroup);
  const hornPulse = addRingPulse(group, HORN.x, hornY, HORN.z, { color: 0xa9e8d0, inner: 2.0, outer: 2.65, segs: 64, lift: 0.26, dur: 2.8, grow: 6.6, opacity: 0.44 });
  // Keep the post and the bell clear of the player's approach — the horn is
  // a quiet place to greet the wind, not a walkable corridor.
  blockers.push({ x: HORN.x, z: HORN.z, r: 1.9 });

  // The horn reads the wind: a soft shimmer creeps through the lip and the
  // rim veil as the player nears — derived, never stored — and the one-shot
  // ring sweeps across the plains on a ring.
  let hornGlow = 0;
  const updateHorn = (dt, shimmer = 0) => {
    hornPulse.update(dt);
    const target = clamp(shimmer, 0, 1);
    hornGlow = damp(hornGlow, target, 2.2, dt);
    hornRimMat.opacity = 0.12 + hornGlow * 0.40;
    hornLipMat.emissive.setHex(0xffc46e).multiplyScalar(0.32 + hornGlow * 0.72);
  };
  const pulseHorn = () => { hornPulse.pulse(); };
  const resetHorn = () => {
    hornPulse.reset?.();
    hornGlow = 0;
    hornRimMat.opacity = 0.12;
    hornLipMat.emissive.setHex(0xffc46e).multiplyScalar(0.32);
  };


  // --- The Windharp: a stand of tuned reeds on the far northwest rim, the one
  // landmark the wind itself plays. Two leaning basalt arms carry a wide
  // crossbar, and six slim emissive reeds hang from it — a soft six-note scale
  // of light that breathes with proximity, bows with the gale and rings once
  // when the surveyor plays it. Derived, never stored: the one-shot pulse is a
  // swell of sky-blue reeds, the bow is driven by the wind drift itself and a
  // fresh expedition drops only the pulse, the veil and the glow. Distinct from
  // the Gale Horn (which blows the wind), the Driftstones (nine stones reading
  // the circle) and the Windvane (a ridge weather instrument): a lyre of reeds
  // that the gale strikes — the frontier's own music, summoned by the wind.
  const harpY = groundHeight(HARP.x, HARP.z);
  // The wind blows toward the dust drift's own line — (+x, -z), from the
  // western rim toward the camp — so the lyre faces down-wind, like the horn
  // bell aimed at the same bearing: the reeds bow toward the camp and the
  // player standing in the approach.
  const harpYaw = Math.atan2(0.68, -0.73);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin basalt disc at ground level, so the harp sits on the plains rather
  // than floating on top of the terrain.
  pb.cyl(2.9, 3.3, 0.22, 24, mats.base, HARP.x, harpY + 0.06, HARP.z, { angle: 60 });
  const harpGroup = new THREE.Group();
  harpGroup.position.set(HARP.x, harpY + 0.15, HARP.z);
  harpGroup.rotation.y = harpYaw;
  // The two arms — slim weathered basalt shafts standing proud of the dais,
  // leaning a touch outward like two shoulders carrying the crossbar.
  const harpArms = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 5.0, 10), mats.frame);
    arm.position.set(side * 2.15, 2.5, 0);
    arm.rotation.z = side * -0.055;
    queueInk(arm, arm.geometry, 18);
    harpArms.push(arm);
    harpGroup.add(arm);
  }
  // The crossbar — a slim slender shaft spanning the arms, the lyre's spine.
  const harpCross = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 4.9, 8), mats.base);
  harpCross.rotation.z = Math.PI / 2;
  harpCross.position.set(0, 4.92, 0);
  queueInk(harpCross, harpCross.geometry, 18);
  harpGroup.add(harpCross);
  // The six reeds — slim emissive vertical strips hanging from the crossbar.
  // Their geometry is translated so the origin is the attachment point: each
  // reed hangs from the crossbar and bows forward in the wind like a banner
  // on a halyard. Distinct from the lip ring (a held sunlit circle) and the
  // seam (a single amber glass line): a stack of six tuned tins of light.
  const reedColors = [0x7fe3c8, 0xffc46e, 0xff9fcf, 0xb8a9ff, 0x9fd4ff, 0xffe9a3];
  const reeds = [];
  for (let i = 0; i < 6; i++) {
    const reedMat = mats.base.clone();
    reedMat.color.setHex(reedColors[i]);
    reedMat.emissive.setHex(reedColors[i]).multiplyScalar(0.22);
    const reedGeo = new THREE.BoxGeometry(0.24, 4.3, 0.05);
    reedGeo.translate(0, -2.15, 0);
    const reed = new THREE.Mesh(reedGeo, reedMat);
    const reedX = -1.72 + i * 0.688;
    reed.position.set(reedX, 4.88, 0);
    reed.rotation.x = -0.05;
    harpGroup.add(reed);
    reeds.push({ mesh: reed, mat: reedMat, color: reedColors[i], phase: i * 1.13 });
  }
  // A thin pale-violet rim-veil at the dais edge, brightening as the harp
  // shimmers and swells.
  const { mat: harpRimMat } = addRimVeil(harpGroup, {
    light: mats.light, color: 0xcabdf3, opacity: 0.12, radius: 3.3, tube: 0.06, segments: 52, y: 0.08,
  });
  setLandmarkLayers(harpGroup);
  landmarkParts.push([harpGroup, [...reeds.map((r) => r.mesh)]]);
  group.add(harpGroup);
  const harpPulse = addRingPulse(group, HARP.x, harpY, HARP.z, { color: 0xc9e3ff, inner: 2.2, outer: 2.85, segs: 64, lift: 0.28, dur: 3.3, grow: 6.4, opacity: 0.40 });
  // Keep the arms and the crossbar clear of the player's approach — the harp
  // is a quiet place to greet the wind, not a walkable corridor.
  blockers.push({ x: HARP.x, z: HARP.z, r: 2.3 });

  // The harp reads the wind: a soft glow creeps through the reeds and the rim
  // veil as the player nears, and the reeds bow and brighten with the Gale
  // Horn's gust — derived, never stored — with the one-shot ring sweeping
  // the rim on a play.
  let harpGlow = 0;
  let harpTime = 0;
  const updateHarp = (dt, shimmer = 0, windSwell = 0) => {
    harpPulse.update(dt);
    harpTime += dt;
    const target = clamp(shimmer, 0, 1);
    harpGlow = damp(harpGlow, target, 2.2, dt);
    const swell = clamp(windSwell, 0, 1.5);
    const bow = 0.05 + harpGlow * 0.09 + Math.min(swell, 1) * 0.22;
    const veil = 0.12 + harpGlow * 0.40 + Math.min(swell, 1) * 0.22;
    harpRimMat.opacity = veil;
    for (const reed of reeds) {
      // The bow sits on the wind, the side-sway on the frame clock, and the
      // brightness rides the glow and the gust — the reeds sing whichever
      // way the wind blows.
      reed.mesh.rotation.x = -(bow + Math.sin(harpTime * 1.7 + reed.phase) * 0.028);
      reed.mesh.rotation.z = Math.sin(harpTime * 1.3 + reed.phase * 1.7) * (0.05 + Math.min(swell, 1) * 0.06);
      reed.mat.emissive.setHex(reed.color).multiplyScalar(0.22 + harpGlow * 0.45 + Math.min(swell, 1) * 0.85);
    }
  };
  const pulseHarp = () => { harpPulse.pulse(); };
  const resetHarp = () => {
    harpPulse.reset?.();
    harpGlow = 0;
    harpTime = 0;
    harpRimMat.opacity = 0.12;
    for (const reed of reeds) {
      reed.mesh.rotation.x = -0.05;
      reed.mesh.rotation.z = 0;
      reed.mat.emissive.setHex(reed.color).multiplyScalar(0.22);
    }
  };

  // --- The Dust Bell: a shallow deflation basin on the open western plains,
  // west of the road between the Signal Ridge beacon and the Driftstones — a
  // flat sunken bowl of dark fine sand ringed by small stones, with a single
  // flat-topped tap stone at its centre. It is the one landmark the wind
  // gathers: the surveyor taps the bore, the basin exhales the fine dust back
  // out across the plains, and the survey logs the tap once. Derived, never
  // stored: the rim breathes with proximity, the exhale is a transient of
  // motes, and a fresh expedition drops only the ring, the glow and the puff.
  // Distinct from the lagoon (a still pool), the driftstones (nine stones
  // reading the circle), the gate (a waymark), the horn (blows the gale), the
  // harp (the reeds the gale plays) and the hollow (the broken tower): a bowl
  // that holds the dust and exhales it — the frontier's own breath.
  const bellY = groundHeight(BELL.x, BELL.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin wide disc at ground level, dark like the hollow a lens takes: the
  // hollow the dust gathers in. Kept as one merged plate so the basin sits on
  // the plains rather than floating on top of the terrain.
  pb.cyl(5.0, 5.7, 0.22, 36, mats.dark, BELL.x, bellY + 0.06, BELL.z, { angle: 60 });
  // A ring of small basalt stones hugging the rim — deterministic angles so
  // the shore reads the same every load, and kept clear of the tap stone.
  for (let i = 0; i < 5; i++) {
    const az = (i / 5) * Math.PI * 2 + 0.35;
    const sr = 4.55 + (i % 2) * 0.55;
    const sx = BELL.x + Math.sin(az) * sr;
    const sz = BELL.z + Math.cos(az) * sr;
    const sy = groundHeight(sx, sz);
    const rw = 0.55 + (i % 3) * 0.22;
    let rockG = new THREE.IcosahedronGeometry(rw, 1);
    if (rockG.index) rockG = rockG.toNonIndexed();
    rockG.rotateY(az * 2.1);
    rockG.translate(sx, sy + rw * 0.32, sz);
    pb.add(rockG, mats.rock, { angle: 50 });
  }
  const bellGroup = new THREE.Group();
  bellGroup.position.set(BELL.x, bellY + 0.15, BELL.z);
  // The tap stone — a short, flat-topped basalt slab at the bowl's centre,
  // the one surface the surveyor taps. A pale amber lip at its crown keeps
  // the stone readable in the dusk, like the lip ring on the horn.
  const bellTap = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.55, 0.42, 20), mats.base.clone());
  bellTap.material.color.setHex(0x54455e);
  bellTap.material.emissive.setHex(0xffb968).multiplyScalar(0.30);
  bellTap.position.y = 0.40;
  queueInk(bellTap, bellTap.geometry, 18);
  bellGroup.add(bellTap);
  // A thin warm rim-veil hugging the dais edge, brightening as the basin
  // breathes as you near — the one light the dust bell holds.
  const { mat: bellRimMat } = addRimVeil(bellGroup, {
    light: mats.light, color: 0xffd8a8, opacity: 0.12, radius: 5.0, tube: 0.07, segments: 64, y: 0.08,
  });
  // The exhale: a pool of fine dust motes that rise and drift outward off
  // the basin the moment the surveyor taps it — a transient burst, never a
  // stored hold, animated on the frame clock and hidden once they settle.
  const bellBurst = addMoteBurst(bellGroup, {
    color: 0xe8d2b0, count: 14, y: 0.45, fall: 0.35,
    size: 1.5, grow: 4.6, opacity: 0.32, flicker: 9.0,
    motion: {
      seedStep: 2.391, duration: 1.35, durationStep: 0.22, spread: 1.15, sway: 0.7,
      rise: 1.35, riseStep: 0.42, spin: 1.6, spinStep: 0.5, xSwayRate: 1.7, zSpreadRate: 1.31, zSwayRate: 0.83,
    },
  });
  setLandmarkLayers(bellGroup);
  landmarkParts.push([bellGroup, []]);
  group.add(bellGroup);
  const bellPulse = addRingPulse(group, BELL.x, bellY, BELL.z, { color: 0xffd8a8, inner: 2.2, outer: 2.95, segs: 64, lift: 0.30, dur: 3.0, grow: 6.0, opacity: 0.38 });
  // Keep the tap stone clear of the player's approach — the bell is a quiet
  // place to greet the wind, not a walkable corridor.
  blockers.push({ x: BELL.x, z: BELL.z, r: 1.55 });

  // The basin reads the wind: a soft shimmer creeps through the rim veil and
  // the tap stone as the player nears — derived, never stored — and the
  // one-shot pulse sweeps across the plains and the exhale rises on a tap.
  let bellGlow = 0;
  let bellTime = 0;
  const updateBell = (dt, shimmer = 0) => {
    bellPulse.update(dt);
    bellTime += dt;
    const target = clamp(shimmer, 0, 1);
    bellGlow = damp(bellGlow, target, 2.2, dt);
    bellRimMat.opacity = 0.12 + bellGlow * 0.38;
    bellTap.material.emissive.setHex(0xffb968).multiplyScalar(0.30 + bellGlow * 0.62);
    bellBurst.update(dt, bellTime);
  };
  const pulseBell = () => {
    bellPulse.pulse();
    bellBurst.pulse();
  };
  const resetBell = () => {
    bellPulse.reset?.();
    bellGlow = 0;
    bellTime = 0;
    bellRimMat.opacity = 0.12;
    bellTap.material.emissive.setHex(0xffb968).multiplyScalar(0.30);
    bellBurst.reset();
  };

  // --- The Hearth: a cold fire ring on the open western plains, the one
  // landmark the frontier never had — nothing burns. An unlit ring of dark
  // basalt stones around a dark ember bed, with slim emissive flame tongues
  // that flicker on the frame clock as you near and a one-shot ember burst
  // when you stoke the fire. Derived, never stored: the ember bed breathes
  // through the proximity shimmer and the ring ripples across the plains on
  // a stoke. Distinct from the dust bell (a bowl of fine dust that exhales),
  // the driftstones (nine stones reading the circle), the lagoon (a still
  // pool), the cavity (a deep crater that hums) and the spire (a twin-axis
  // crystal formation): a fire, never a waymark or a shaft.
  const hearthY = groundHeight(HEARTH.x, HEARTH.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin dark basalt disc at ground level, so the ring sits on the plains
  // rather than floating on top of the terrain.
  pb.cyl(4.5, 5.1, 0.22, 30, mats.dark, HEARTH.x, hearthY + 0.06, HEARTH.z, { angle: 60 });
  // A ring of dark basalt stones hugging the bowl's lip — deterministic angles
  // so the rim reads the same every load, and kept clear of the fire itself.
  for (let i = 0; i < 8; i++) {
    const az = (i / 8) * Math.PI * 2 + 0.40;
    const sr = 3.30 + (i % 2) * 0.55;
    const sx = HEARTH.x + Math.sin(az) * sr;
    const sz = HEARTH.z + Math.cos(az) * sr;
    const sy = groundHeight(sx, sz);
    const rw = 0.52 + (i % 3) * 0.24;
    let rockG = new THREE.IcosahedronGeometry(rw, 1);
    if (rockG.index) rockG = rockG.toNonIndexed();
    rockG.rotateY(az * 2.3);
    rockG.translate(sx, sy + rw * 0.34, sz);
    pb.add(rockG, mats.rock, { angle: 50 });
  }
  const hearthGroup = new THREE.Group();
  hearthGroup.position.set(HEARTH.x, hearthY + 0.15, HEARTH.z);
  // The fire bowl — a low dark ring of stone around the ember bed, the one
  // proud edge the whole ring hangs on. A slim proud collar at the lip keeps
  // the bowl readable in the dusk, like the well's rim.
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 1.95, 0.42, 26, 1, true), mats.rock.clone());
  bowl.material.color.setHex(0x241c2e);
  bowl.position.y = 0.24;
  queueInk(bowl, bowl.geometry, 22);
  hearthGroup.add(bowl);
  const bowlRim = new THREE.Mesh(new THREE.TorusGeometry(2.12, 0.14, 6, 34), mats.dark);
  bowlRim.rotation.x = Math.PI / 2;
  bowlRim.position.y = 0.45;
  hearthGroup.add(bowlRim);
  // The ember bed — a low disc of dark warm clay with a warm ember emissive,
  // the one light the ring holds. It breathes with the proximity shimmer.
  const emberMat = mats.dark.clone();
  emberMat.color.setHex(0x2c1d16);
  emberMat.emissive.setHex(0xff7a3d).multiplyScalar(0.34);
  const ember = new THREE.Mesh(new THREE.CircleGeometry(1.92, 26), emberMat);
  ember.rotation.x = -Math.PI / 2;
  ember.position.y = 0.22;
  hearthGroup.add(ember);
  // The flame tongues — three slim emissive cones with their origin at the
  // base, so they flicker like banners on a halyard. Thin and low, a campfire
  // not a torch: their flicker rides the frame clock and fades with distance.
  const emberTex = sharedMoteTex;
  const tongueGeo = new THREE.ConeGeometry(1, 1, 8);
  tongueGeo.translate(0, 0.5, 0);
  const tongueEmissiveAttr = attachInstanceEmissive(tongueGeo, 3);
  const tongueInst = new THREE.InstancedMesh(tongueGeo, instEmissiveMat, 3);
  tongueInst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.1, 0), 2.2);
  tongueInst.boundingBox = tongueInst.boundingSphere.getBoundingBox(new THREE.Box3());
  hearthGroup.add(tongueInst);
  const tongues = [];
  for (let i = 0; i < 3; i++) {
    const tx = [0, -0.42, 0.44][i];
    const tz = [0, 0.30, -0.27][i];
    const baseR = 0.44 - i * 0.05;
    const baseH = 1.18 + i * 0.24;
    const tongue = new THREE.Object3D();
    tongue.position.set(tx, 0.30, tz);
    tongue.rotation.y = i * 1.05;
    tongue.userData = { baseR, baseH, emissiveProxy: createInstanceEmissiveProxy(tongueEmissiveAttr, i) };
    tongue.userData.emissiveProxy.setEmissive(0xffb968, 0.90);
    tongueInst.setColorAt(i, _instColor.setHex(0xff7a3d));
    hearthGroup.add(tongue);
    tongues.push(tongue);
  }
  tongueEmissiveAttr.needsUpdate = true;
  tongueInst.instanceColor.needsUpdate = true;
  const tongueScratchMat = new THREE.Matrix4();
  const tongueScaleVec = new THREE.Vector3();
  const syncTongues = () => {
    for (let i = 0; i < tongues.length; i++) {
      const t = tongues[i];
      const { baseR, baseH } = t.userData;
      tongueScratchMat.compose(
        t.position,
        t.quaternion,
        tongueScaleVec.set(t.scale.x * baseR, t.scale.y * baseH, t.scale.z * baseR),
      );
      tongueInst.setMatrixAt(i, tongueScratchMat);
    }
    tongueInst.instanceMatrix.needsUpdate = true;
  };
  syncTongues();
  // A soft additive halo over the fire — warm and low, sized like a held
  // glow inside the flame, faded with distance like everything else.
  const { sprite: fireHalo, mat: haloMat } = addHalo(hearthGroup, {
    map: emberTex, color: 0xffa14d, opacity: 0.10, y: 0.95, size: 2.6,
  });
  // A warm rim-veil hugging the dais edge, brightening as the hearth breathes.
  const { mat: hearthRimMat } = addRimVeil(hearthGroup, {
    light: mats.light, color: 0xffc98a, opacity: 0.12, radius: 4.5, tube: 0.06, segments: 64, y: 0.08,
  });
  // The stoke burst: a pool of fine embers that rise off the bed the moment
  // the surveyor stokes the fire — a transient of light, never a stored hold,
  // animated on the frame clock and hidden once they settle.
  const emberMotion = {
    seedStep: 2.53, duration: 1.15, durationStep: 0.26, spread: 1.05, sway: 0.62,
    rise: 1.55, riseStep: 0.52, spin: 2.1, spinStep: 0.6,
  };
  const hearthBurst = addMoteBurst(hearthGroup, {
    map: emberTex, color: 0xffd9a8, count: 12, y: 0.45, fall: 0.42,
    size: 1.35, grow: 3.9, opacity: 0.34, flicker: 10.0,
    motion: emberMotion,
  });
  setLandmarkLayers(hearthGroup);
  landmarkParts.push([hearthGroup, [...tongues]]);
  group.add(hearthGroup);
  const hearthPulse = addRingPulse(group, HEARTH.x, hearthY, HEARTH.z, { color: 0xffc98a, inner: 1.6, outer: 2.2, segs: 56, lift: 0.26, dur: 2.4, grow: 5.5, opacity: 0.34 });
  // Keep the fire bowl clear of the player's approach — the hearth is a
  // quiet place to warm, not a walkable corridor.
  blockers.push({ x: HEARTH.x, z: HEARTH.z, r: 1.95 });

  // The hearth reads the air: a quiet shimmer through the ember bed and the
  // flame as the player nears — derived, never stored — and the one-shot ring
  // ripples across the plains and the embers rise on a stoke.
  let hearthGlow = 0;
  let hearthTime = 0;
  const updateHearth = (dt, shimmer = 0) => {
    hearthPulse.update(dt);
    hearthTime += dt;
    const target = clamp(shimmer, 0, 1);
    hearthGlow = damp(hearthGlow, target, 2.2, dt);
    hearthRimMat.opacity = 0.12 + hearthGlow * 0.40;
    emberMat.emissive.setHex(0xff7a3d).multiplyScalar(0.34 + hearthGlow * 0.72);
    haloMat.opacity = 0.10 + hearthGlow * 0.30 + 0.06 * Math.sin(hearthTime * 9.0);
    const haloScale = 2.6 + hearthGlow * 0.9;
    fireHalo.scale.set(haloScale, haloScale, 1);
    for (let i = 0; i < tongues.length; i++) {
      const tongue = tongues[i];
      const phase = hearthTime * (5.6 + i * 1.7) + i * 2.4;
      const flick = 0.82 + 0.28 * Math.sin(phase);
      const base = 0.22 + hearthGlow * 0.85;
      tongue.scale.set(0.72 + 0.16 * Math.sin(hearthTime * 7.3 + i * 1.9), Math.max(0.05, base * flick), 0.72 + 0.16 * Math.sin(hearthTime * 6.1 + i * 2.3));
      tongue.userData.emissiveProxy.setEmissive(0xffb968, 0.32 + hearthGlow * 0.80 + 0.16 * Math.sin(phase * 1.7));
    }
    tongueEmissiveAttr.needsUpdate = true;
    syncTongues();
    hearthBurst.update(dt, hearthTime);
  };
  const pulseHearth = () => {
    hearthPulse.pulse();
    hearthBurst.pulse();
  };
  const resetHearth = () => {
    hearthPulse.reset?.();
    hearthGlow = 0;
    hearthTime = 0;
    hearthRimMat.opacity = 0.12;
    emberMat.emissive.setHex(0xff7a3d).multiplyScalar(0.34);
    haloMat.opacity = 0.10;
    fireHalo.scale.set(2.6, 2.6, 1);
    for (let i = 0; i < tongues.length; i++) {
      tongues[i].scale.set(0.72, 0.22, 0.72);
      tongues[i].userData.emissiveProxy.setEmissive(0xffb968, 0.32);
    }
    tongueEmissiveAttr.needsUpdate = true;
    syncTongues();
    hearthBurst.reset();
  };

  // --- The Sunstalk: a living bloom on the open western plains — the one
  // landmark the frontier never had: nothing alive. A leaning stalk of toon
  // green on a dark dais, a bloom head of seven mint petals around a warm
  // amber heart that opens as you near, and a one-shot pollen burst with the
  // pinch. Derived, never stored: the bloom opens with proximity on its own
  // clock, the pollen rises on a pinch and the survey logs the pinch once.
  // Distinct from the Hearth (a fire — nothing burns, here nothing moves),
  // the lagoon (water), the horn (wind) and the driftstones (stones reading
  // the circle): a living thing, never a waymark, a shaft or a signal.
  const sunstalkY = groundHeight(SUNSTALK.x, SUNSTALK.z);
  // Dais plate (merged static props) — a thin dark stone disc at ground
  // level, so the stalk stands on the plains rather than floating above them.
  pb.cyl(1.9, 2.25, 0.2, 22, mats.dark, SUNSTALK.x, sunstalkY + 0.05, SUNSTALK.z, { angle: 60 });
  // A leaning teal collar of blades at the foot of the stalk — deterministic
  // angles so the collar reads the same every load, kept clear of the bloom.
  for (let i = 0; i < 6; i++) {
    const az = (i / 6) * Math.PI * 2 + 0.35;
    const sx = SUNSTALK.x + Math.sin(az) * 1.55;
    const sz = SUNSTALK.z + Math.cos(az) * 1.55;
    const sy = groundHeight(sx, sz);
    const blades = 2 + (i % 2);
    for (let k = 0; k < blades; k++) {
      const lean = 0.28 + (k % 3) * 0.13;
      const len = 0.58 + (k % 2) * 0.32;
      const gcone = new THREE.ConeGeometry(0.14, len, 5);
      gcone.translate(0, len / 2, 0);
      gcone.rotateZ(lean);
      gcone.rotateY(az + k * 2.1);
      gcone.translate(sx + (k % 2) * 0.18 - 0.09, sy + 0.05, sz + (k % 2) * 0.18 - 0.09);
      pb.add(gcone, i % 2 === 0 ? mats.plant : mats.plantLight, { angle: 10 });
    }
  }
  const sunstalkGroup = new THREE.Group();
  sunstalkGroup.position.set(SUNSTALK.x, sunstalkY + 0.13, SUNSTALK.z);
  const sunstalkInkMat = new THREE.LineBasicMaterial({ color: 0x1c2b20 });
  // The stalk — a slim tapered stem leaning gently off-plumb, the spine of
  // the bloom. Dark toon green inked like the other rooted props.
  const stalkGeo = new THREE.CylinderGeometry(0.075, 0.20, 2.35, 8);
  stalkGeo.translate(0, 1.175, 0);
  const stalkMat = mats.plant.clone();
  stalkMat.color.setHex(0x2c5e44);
  const stalk = new THREE.Mesh(stalkGeo, stalkMat);
  stalk.rotation.z = 0.06;
  queueInk(stalk, stalkGeo, 20, sunstalkInkMat);
  sunstalkGroup.add(stalk);
  // The bloom head — a pivot at the stalk's crown carrying the heart and seven
  // petals around it. The stalk leans off plumb by 0.06 rad, so its crown sits
  // at x = -sin(0.06) * 2.35 ~= -0.14 — the pivot hangs on the crown's true
  // tip, not on the plumb axis. The pivot nods with the wind on its own clock
  // so the flower reads as alive, never as a static prop.
  const bloom = new THREE.Group();
  bloom.position.set(-0.14, 2.44, 0);
  sunstalkGroup.add(bloom);
  // The heart — a warm amber core that dims as you leave and brightens as you
  // near, the one light the bloom holds. It sits at the bloom's crown, above
  // the petals' base.
  const heartMat = mats.base.clone();
  heartMat.color.setHex(0x2c1d16);
  heartMat.emissive.setHex(0xffd88a).multiplyScalar(0.34);
  const heart = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), heartMat);
  heart.position.set(0, 0.12, 0);
  bloom.add(heart);
  // Seven petals radiating from the heart — each on its own hinge so it can
  // tilt open as you near, the one readable sign the flower is awake. Mint
  // green petals with a soft teal emissive, distinct from the plant sage and
  // the hearth's amber fire.
  const petalGeo = new THREE.BoxGeometry(0.27, 1.02, 0.035);
  petalGeo.translate(0, 0.51, 0);
  const petalEmissiveAttr = attachInstanceEmissive(petalGeo, 7);
  const petalInst = new THREE.InstancedMesh(petalGeo, instEmissiveMat, 7);
  petalInst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.55, 0), 1.5);
  petalInst.boundingBox = petalInst.boundingSphere.getBoundingBox(new THREE.Box3());
  bloom.add(petalInst);
  const petals = [];
  const petalHinges = [];
  for (let i = 0; i < 7; i++) {
    const az = (i / 7) * Math.PI * 2 + 0.24;
    const hinge = new THREE.Group();
    hinge.rotation.y = az;
    hinge.position.set(0, 0.06, 0);
    hinge.updateMatrix();
    bloom.add(hinge);
    const petal = new THREE.Object3D();
    petal.rotation.x = 0.28;
    petal.userData.emissiveProxy = createInstanceEmissiveProxy(petalEmissiveAttr, i);
    petal.userData.emissiveProxy.setEmissive(0x2fa87c, 0.30);
    petalInst.setColorAt(i, _instColor.setHex(0x6fbf85));
    hinge.add(petal);
    petalHinges.push(hinge);
    petals.push(petal);
  }
  petalEmissiveAttr.needsUpdate = true;
  petalInst.instanceColor.needsUpdate = true;
  const petalScratchMat = new THREE.Matrix4();
  const syncPetals = () => {
    for (let i = 0; i < petals.length; i++) {
      petals[i].updateMatrix();
      petalScratchMat.multiplyMatrices(petalHinges[i].matrix, petals[i].matrix);
      petalInst.setMatrixAt(i, petalScratchMat);
    }
    petalInst.instanceMatrix.needsUpdate = true;
  };
  syncPetals();
  // A soft additive halo over the bloom — pale chartreuse, fading with
  // distance like the hearth's halo but brighter and never a held beam.
  const sunstalkTex = moteTexture();
  const { sprite: bloomHalo, mat: bloomHaloMat } = addHalo(sunstalkGroup, {
    map: sunstalkTex, color: 0xd7f0a2, opacity: 0.10, x: -0.14, y: 2.56, size: 2.4,
  });
  // A faint rim-veil hugging the dais edge, brightening as the bloom breathes.
  const { mat: sunstalkRimMat } = addRimVeil(sunstalkGroup, {
    light: mats.light, color: 0xd7f0a2, opacity: 0.12, radius: 1.9, tube: 0.06, segments: 64, y: 0.06,
  });
  // The pinch burst: a pool of fine pale pollen motes that rise off the
  // bloom the moment the surveyor pinches it — a transient of light, never a
  // stored hold, animated on the frame clock and hidden once they settle.
  const sunstalkBurst = addMoteBurst(sunstalkGroup, {
    map: sunstalkTex, color: 0xe8f5b0, count: 12, x: -0.14, y: 2.48, fall: 0.55,
    size: 1.15, grow: 3.2, opacity: 0.30, flicker: 9.0,
    motion: emberMotion,
  });
  setLandmarkLayers(sunstalkGroup);
  landmarkParts.push([sunstalkGroup, [bloom]]);
  group.add(sunstalkGroup);
  const sunstalkPulse = addRingPulse(group, SUNSTALK.x, sunstalkY, SUNSTALK.z, { color: 0xd7f0a2, inner: 1.5, outer: 2.1, segs: 56, lift: 0.28, dur: 2.4, grow: 5.5, opacity: 0.30 });
  // Keep the stalk and bloom clear of the player's approach — the sunstalk
  // is a quiet thing to look at, not a walkable corridor.
  blockers.push({ x: SUNSTALK.x, z: SUNSTALK.z, r: 1.55 });

  // The sunstalk reads the air: a gentle shimmer through the bloom as the
  // player nears — derived, never stored — and the one-shot ring and the
  // pollen drift rise on a pinch.
  let sunstalkGlow = 0;
  let sunstalkTime = 0;
  const updateSunstalk = (dt, shimmer = 0) => {
    sunstalkPulse.update(dt);
    sunstalkTime += dt;
    const target = clamp(shimmer, 0, 1);
    sunstalkGlow = damp(sunstalkGlow, target, 2.2, dt);
    sunstalkRimMat.opacity = 0.12 + sunstalkGlow * 0.40;
    heartMat.emissive.setHex(0xffd88a).multiplyScalar(0.34 + sunstalkGlow * 0.72);
    bloomHaloMat.opacity = 0.10 + sunstalkGlow * 0.22 + 0.05 * Math.sin(sunstalkTime * 8.4);
    const haloScale = 2.4 + sunstalkGlow * 0.55;
    bloomHalo.scale.set(haloScale, haloScale, 1);
    for (let i = 0; i < petals.length; i++) {
      const petal = petals[i];
      const phase = sunstalkTime * 4.6 + i * 0.9;
      const open = 0.28 + sunstalkGlow * 0.86 + 0.06 * Math.sin(phase);
      petal.rotation.x += (open - petal.rotation.x) * Math.min(1, dt * 3.2);
      petal.userData.emissiveProxy.setEmissive(0x2fa87c, 0.30 + sunstalkGlow * 0.65 + 0.08 * Math.sin(phase * 1.6));
    }
    petalEmissiveAttr.needsUpdate = true;
    syncPetals();
    // The bloom nods with the wind on its own clock, never stored.
    bloom.rotation.x = 0.06 + 0.07 * Math.sin(sunstalkTime * 1.7);
    bloom.rotation.z = 0.05 + 0.06 * Math.sin(sunstalkTime * 1.3 + 2.1);
    sunstalkBurst.update(dt, sunstalkTime);
  };
  const pulseSunstalk = () => {
    sunstalkPulse.pulse();
    sunstalkBurst.pulse();
  };
  const resetSunstalk = () => {
    sunstalkPulse.reset?.();
    sunstalkGlow = 0;
    sunstalkTime = 0;
    sunstalkRimMat.opacity = 0.12;
    heartMat.emissive.setHex(0xffd88a).multiplyScalar(0.34);
    bloomHaloMat.opacity = 0.10;
    bloomHalo.scale.set(2.4, 2.4, 1);
    for (let i = 0; i < petals.length; i++) {
      petals[i].rotation.x = 0.28;
      petals[i].userData.emissiveProxy.setEmissive(0x2fa87c, 0.30);
    }
    petalEmissiveAttr.needsUpdate = true;
    syncPetals();
    bloom.rotation.x = 0.06;
    bloom.rotation.z = 0.05;
    sunstalkBurst.reset();
  };

  // --- The Survey Kite: a tall wind-kite on a slim lattice mast on the open
  // western plains, between the Dust Bell and the Hearth — the one landmark
  // the frontier never had: a flying thing. A dark daisy plate, a slim
  // tapered mast, a wide delta canopy with a mint-teal glint and a five-link
  // fluttering streamer tail, all derived, never stored: the canopy streams
  // with the wind on its own clock, the halo swells as you near, the hoist is
  // a one-shot lift with the ring and the tail streaming fat, and the survey
  // logs it once. Distinct from the horn (blows the gale), the harp (the reeds
  // the gale plays), the vane (a ridge weather instrument) and the hollow
  // spire (a broken tower): the one landmark the wind carries away — the
  // frontier's own weather, held up in the air.
  const kiteY = groundHeight(KITE.x, KITE.z);
  // Dais plate (merged static props so it shares one draw call) — a thin dark
  // basalt disc at ground level, sized a little wider than the mast's base.
  pb.cyl(2.2, 2.6, 0.22, 26, mats.dark, KITE.x, kiteY + 0.06, KITE.z, { angle: 60 });
  const kiteGroup = new THREE.Group();
  kiteGroup.position.set(KITE.x, kiteY + 0.15, KITE.z);
  // The mast — a slim tapered pole with ink edges, leaning a touch so the
  // crown reads off-plumb, like the sunstalk's spine.
  const mastGeo = new THREE.CylinderGeometry(0.075, 0.19, 4.55, 8);
  mastGeo.translate(0, 2.275, 0);
  const mastMat = mats.dark.clone();
  mastMat.color.setHex(0x3e3349);
  const mast = new THREE.Mesh(mastGeo, mastMat);
  mast.rotation.z = 0.045;
  queueInk(mast, mastGeo, 20);
  kiteGroup.add(mast);
  // A small mint cap ring at the crown — the one light the kite holds, the
  // landmark's own mast-lights. Brightens with the shimmer, like the vane.
  const capMat = mats.base.clone();
  capMat.color.setHex(0x7fffd4);
  capMat.emissive.setHex(0x7fffd4).multiplyScalar(0.40);
  const capRing = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.055, 6, 20), capMat);
  // Crown sits at x = -sin(0.045) * 4.55 ~= -0.20, y = 4.55 — the kite hangs
  // on the mast's true crown, not on the plumb axis.
  capRing.position.set(-0.20, 4.53, 0);
  capRing.rotation.x = Math.PI / 2;
  queueInk(capRing, capRing.geometry, 20);
  kiteGroup.add(capRing);
  // The canopy — a wide delta of cloth with a shallow ridge down its spine,
  // a soft mint-teal emissive that breathes with the proximity glow, like the
  // hearth's flame tongues and the sunstalk's heart. It lifts with the hoist.
  const canopyGroup = new THREE.Group();
  canopyGroup.position.set(-0.20, 4.78, 0);
  kiteGroup.add(canopyGroup);
  // A shallow-ridged delta: nose, two swept tips and a tail point, with the
  // spine raised so the canopy reads as a wing, not a flat sheet.
  const canopyGeo = new THREE.BufferGeometry();
  const canopyVerts = new Float32Array([
    // Left half — nose, tail, left tip (the spine raised, the wings sloped)
    0, 0.38, 1.08,   0, 0.16, -1.62,   -2.24, 0.00, -0.44,
    // Right half — nose, right tip, tail
    0, 0.38, 1.08,   2.24, 0.00, -0.44,   0, 0.16, -1.62,
  ]);
  canopyGeo.setAttribute('position', new THREE.BufferAttribute(canopyVerts, 3));
  canopyGeo.setIndex([0, 1, 2, 3, 4, 5]);
  canopyGeo.computeVertexNormals();
  const canopyMat = mats.base.clone();
  canopyMat.color.setHex(0x7fffd4);
  canopyMat.emissive.setHex(0x2fb89c).multiplyScalar(0.28);
  canopyMat.side = THREE.DoubleSide;
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.rotation.x = 0.10;
  queueInk(canopy, canopyGeo, 28);
  canopyGroup.add(canopy);
  // A slim spine strap down the middle of the canopy — the one hinge the
  // cloth flies around. A slim dark strip, like the mast's spine.
  const strapMat = mats.dark.clone();
  strapMat.color.setHex(0x2c2333);
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.040, 2.52, 6), strapMat);
  strap.rotation.x = Math.PI / 2 - 0.082;
  strap.position.set(0, 0.26, -0.24);
  canopyGroup.add(strap);
  // The streamer tail — five narrow ribbon links trailing off the canopy's
  // tail point, each a thin plate hinged at the last, fluttering with the
  // wind so the kite reads as alive from afar. The first link is the pivot.
  const tailLinks = [];
  let tailParent = canopyGroup;
  const tailTex = sharedMoteTex;
  const tailLinkGeo = new THREE.BoxGeometry(1, 0.022, 0.54);
  tailLinkGeo.translate(0, 0, -0.26);
  const tailEmissiveAttr = attachInstanceEmissive(tailLinkGeo, 5);
  const tailLinkInst = new THREE.InstancedMesh(tailLinkGeo, instEmissiveDoubleMat, 5);
  tailLinkInst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -2.8), 3.6);
  tailLinkInst.boundingBox = tailLinkInst.boundingSphere.getBoundingBox(new THREE.Box3());
  // Each tail link box has bounding radius 0.288..0.319 < minOutlineRadius (0.35),
  // so keep the batch on layer 1 (excluded from the normal/depth outline pass).
  tailLinkInst.layers.set(1);
  tailLinkInst.userData.keepLayer = true;
  canopyGroup.add(tailLinkInst);
  for (let i = 0; i < 5; i++) {
    const linkGroup = new THREE.Group();
    // The first link hangs at the canopy's tail point; each later link rides
    // at the previous link's tip so the chain reads as a whip, not a ladder.
    linkGroup.position.set(0, i === 0 ? 0.14 : -0.030, i === 0 ? -1.58 : -0.50);
    tailParent.add(linkGroup);
    const linkMat = createInstanceEmissiveProxy(tailEmissiveAttr, i);
    linkMat.setEmissive(i % 2 === 0 ? 0xc98a50 : 0x2fb89c, 0.34 + i * 0.055);
    tailLinkInst.setColorAt(i, _instColor.setHex(i % 2 === 0 ? 0xe6c889 : 0x7fffd4));
    const link = new THREE.Object3D();
    link.scale.set(0.34 - i * 0.035, 1, 1);
    link.updateMatrix();
    linkGroup.add(link);
    queueInk(link, tailLinkGeo, 12);
    tailLinks.push({ group: linkGroup, link, mat: linkMat, phase: i * 0.9 });
    tailParent = linkGroup;
  }
  tailEmissiveAttr.needsUpdate = true;
  tailLinkInst.instanceColor.needsUpdate = true;
  const tailAccMat = new THREE.Matrix4();
  const tailScratchMat = new THREE.Matrix4();
  const syncTailLinks = () => {
    tailAccMat.identity();
    for (let i = 0; i < tailLinks.length; i++) {
      const { group: lg, link } = tailLinks[i];
      lg.updateMatrix();
      tailAccMat.multiply(lg.matrix);
      tailScratchMat.multiplyMatrices(tailAccMat, link.matrix);
      tailLinkInst.setMatrixAt(i, tailScratchMat);
    }
    tailLinkInst.instanceMatrix.needsUpdate = true;
  };
  syncTailLinks();
  // A soft additive halo over the canopy — a pale sky-cyan glint, the
  // landmark's own weather-light, swelling with proximity and the lift.
  const { sprite: kiteHalo, mat: kiteHaloMat } = addHalo(kiteGroup, {
    map: tailTex, color: 0xaff0ff, opacity: 0.10, x: -0.20, y: 4.86, size: 2.0,
  });
  // A faint sky-cyan rim-veil hugging the dais edge, brightening with the shimmer.
  const { mat: kiteRimMat } = addRimVeil(kiteGroup, {
    light: mats.light, color: 0x9fe0ee, opacity: 0.12, radius: 2.2, tube: 0.06, segments: 52, y: 0.06,
  });
  setLandmarkLayers(kiteGroup);
  landmarkParts.push([kiteGroup, [canopyGroup, ...tailLinks.map((l) => l.group)]]);
  group.add(kiteGroup);
  const kitePulse = addRingPulse(group, KITE.x, kiteY, KITE.z, { color: 0xa9e9ff, inner: 1.7, outer: 2.3, segs: 56, lift: 0.26, dur: 2.6, grow: 5.2, opacity: 0.30 });
  // Keep the mast and canopy clear of the player's approach — the kite is a
  // thing to greet the wind, not a walkable corridor.
  blockers.push({ x: KITE.x, z: KITE.z, r: 1.45 });

  // The kite reads the wind: the canopy streams and the halo swells as the
  // player nears — derived, never stored — and the one-shot ring and the
  // tail streaming fat rise on the hoist, never held.
  let kiteGlow = 0;
  let kiteTime = 0;
  let kiteLift = 0;
  const updateKite = (dt, shimmer = 0, windSwell = 0) => {
    kitePulse.update(dt);
    kiteTime += dt;
    kiteLift = Math.max(0, kiteLift - dt / 2.3);
    const target = clamp(shimmer, 0, 1);
    kiteGlow = damp(kiteGlow, target, 2.2, dt);
    const lift = kiteLift;
    const swell = clamp(windSwell, 0, 1.5);
    kiteRimMat.opacity = 0.12 + kiteGlow * 0.40;
    capMat.emissive.setHex(0x7fffd4).multiplyScalar(0.40 + kiteGlow * 0.62);
    kiteHaloMat.opacity = 0.10 + kiteGlow * 0.24 + Math.min(swell, 1) * 0.20 + 0.045 * Math.sin(kiteTime * 8.1);
    const haloScale = 2.0 + kiteGlow * 0.55 + Math.min(swell, 1) * 0.30;
    kiteHalo.scale.set(haloScale, haloScale, 1);
    canopyGroup.position.set(-0.20, 4.78 + 0.30 * lift, 0);
    canopyGroup.rotation.x = 0.10 + 0.06 * Math.sin(kiteTime * 1.9) + 0.22 * lift;
    canopyGroup.rotation.z = 0.16 * Math.sin(kiteTime * 1.27 + 2.2) * (0.35 + Math.min(swell, 1) * 0.55) - 0.08 * lift;
    // The tail streams with the Serath wind (+x, -z) — the canopy swings into
    // the breeze on its own clock, so the tail rides the way the dust drift does.
    canopyGroup.rotation.y = -0.75 + 0.14 * Math.sin(kiteTime * 0.83);
    canopyMat.emissive.setHex(0x2fb89c).multiplyScalar(0.28 + kiteGlow * 0.58 + Math.min(swell, 1) * 0.62);
    for (let i = 0; i < tailLinks.length; i++) {
      const link = tailLinks[i];
      const frac = i / tailLinks.length;
      const bow = 0.36 + 0.52 * frac + 0.55 * lift + Math.min(swell, 1) * 0.28;
      link.group.rotation.y = Math.sin(kiteTime * 5.5 - i * 0.85) * bow;
      link.group.rotation.x = Math.sin(kiteTime * 3.1 + i * 0.6) * (0.16 + 0.18 * lift);
      link.mat.setEmissive(i % 2 === 0 ? 0xc98a50 : 0x2fb89c, 0.30 + kiteGlow * 0.55 + Math.min(swell, 1) * 0.55);
    }
    tailEmissiveAttr.needsUpdate = true;
    syncTailLinks();
  };
  const pulseKite = () => {
    kitePulse.pulse();
    kiteLift = 1;
  };
  const resetKite = () => {
    kitePulse.reset?.();
    kiteGlow = 0;
    kiteTime = 0;
    kiteLift = 0;
    kiteRimMat.opacity = 0.12;
    capMat.emissive.setHex(0x7fffd4).multiplyScalar(0.40);
    kiteHaloMat.opacity = 0.10;
    kiteHalo.scale.set(2.0, 2.0, 1);
    canopyGroup.position.set(-0.20, 4.78, 0);
    canopyGroup.rotation.x = 0.10;
    canopyGroup.rotation.y = -0.75;
    canopyGroup.rotation.z = 0;
    canopyMat.emissive.setHex(0x2fb89c).multiplyScalar(0.28);
    for (let i = 0; i < tailLinks.length; i++) {
      tailLinks[i].group.rotation.y = 0;
      tailLinks[i].group.rotation.x = 0;
      tailLinks[i].mat.setEmissive(i % 2 === 0 ? 0xc98a50 : 0x2fb89c, 0.34 + i * 0.055);
    }
    tailEmissiveAttr.needsUpdate = true;
    syncTailLinks();
  };

  // --- The Starwell: a shallow stone basin on the open western plains, out
  // west of the road between the Hearth and the Hollow Spire — the one
  // landmark the frontier never had: a well that holds the night sky. A dark
  // basalt basin, a sky-glass pool of frozen dusk ringed with seven quartz
  // prisms and a faint periwinkle rim veil. Derived, never stored: the
  // prisms and the pool breathe with proximity on their own clock, the motes
  // rise on the look and the survey logs the look once. Distinct from the
  // Dry Well (a cold, dry water source), the Stillwater Lagoon (a still
  // pool) and the Piezo Cavity (a deep crater): a basin that holds the sky,
  // never a waymark, a ruin or a held signal.
  const starwellY = groundHeight(STARWELL.x, STARWELL.z);
  // Dais plate (merged static props) — a thin dark stone disc at ground level,
  // so the basin stands on the plains rather than floating on top of them.
  pb.cyl(3.6, 4.0, 0.22, 26, mats.dark, STARWELL.x, starwellY + 0.06, STARWELL.z, { angle: 60 });
  const starwellGroup = new THREE.Group();
  starwellGroup.position.set(STARWELL.x, starwellY + 0.15, STARWELL.z);
  // The basin hull — a slim dark stone band open at the top, the one layer
  // the player cannot reach — just the hold the sky sits in. A wide,
  // shallow ring rather than a tall shaft, so the pool reads from standing
  // distance, like the lagoon's still water.
  const starwellShaftGeo = new THREE.CylinderGeometry(1.48, 1.66, 0.55, 18, 1, true);
  starwellShaftGeo.translate(0, 0.275, 0);
  const shaftMat = mats.dark.clone();
  shaftMat.color.setHex(0x3a3145);
  const starwellShaft = new THREE.Mesh(starwellShaftGeo, shaftMat);
  queueInk(starwellShaft, starwellShaftGeo, 24);
  starwellGroup.add(starwellShaft);
  // The sky pool — a deep indigo disc filling the basin, the well holding the
  // night sky instead of a pool of water. A slow-breathing pale pool of
  // frozen dusk, like a living constellation held in glass.
  const starwellSkyMat = new THREE.MeshBasicMaterial({ color: 0x5b68a8, side: THREE.DoubleSide });
  const starwellSky = new THREE.Mesh(new THREE.CircleGeometry(1.50, 32), starwellSkyMat);
  starwellSky.rotation.x = -Math.PI / 2;
  starwellSky.position.y = 0.40;
  starwellGroup.add(starwellSky);
  // A small pool of star motes on the sky pool — pale sparks twinkling on
  // the glass, the one light the well gives back. Additive, layer 1.
  // The stars sit inside a 1.5 m basin that is only seen up close, so they
  // live in their own group, shown only while the well shimmers with
  // proximity (within 52 m) — rendered in a single batched billboard draw call.
  const starwellStarsGroup = new THREE.Group();
  starwellStarsGroup.visible = false;
  starwellGroup.add(starwellStarsGroup);
  const starwellStarsBatch = createBillboardBatch(26, billboardMat, new THREE.Sphere(new THREE.Vector3(0, 0.46, 0), 2.0));
  starwellStarsGroup.add(starwellStarsBatch.mesh);
  const starwellStars = [];
  for (let i = 0; i < 26; i++) {
    const az = (i / 26) * Math.PI * 2 + (i % 3) * 0.19;
    const rr = 0.20 + (i % 5) * 0.26;
    const sx = Math.sin(az) * rr;
    const sz = Math.cos(az) * rr;
    const szScale = 0.14 + (i % 3) * 0.05;
    starwellStarsBatch.setOffset(i, sx, 0.46, sz);
    starwellStarsBatch.setScale(i, szScale, szScale);
    starwellStarsBatch.setColorHex(i, 0xe8ecff);
    starwellStarsBatch.setOpacity(i, 0.85);
    starwellStarsBatch.setRotation(i, 0);
    starwellStars.push({
      sprite: { position: new THREE.Vector3(sx, 0.46, sz), scale: new THREE.Vector3(szScale, szScale, 1), visible: true, parent: starwellStarsGroup },
      mat: { opacity: 0.85 },
      phase: i * 1.27,
    });
  }
  starwellStarsBatch.offsetAttr.needsUpdate = true;
  starwellStarsBatch.scaleAttr.needsUpdate = true;
  starwellStarsBatch.colorAttr.needsUpdate = true;
  starwellStarsBatch.opacityAttr.needsUpdate = true;
  starwellStarsBatch.rotationAttr.needsUpdate = true;
  // The rim — a proud torus at the basin's lip, the well's one proud edge,
  // with a faint periwinkle glint like the kite's cap ring but colder and
  // glassier.
  const starwellRimMat = mats.base.clone();
  starwellRimMat.color.setHex(0x8a90b8);
  starwellRimMat.emissive.setHex(0xa9c8ff).multiplyScalar(0.28);
  const starwellRim = new THREE.Mesh(new THREE.TorusGeometry(1.52, 0.12, 6, 30), starwellRimMat);
  starwellRim.rotation.x = Math.PI / 2;
  starwellRim.position.y = 0.58;
  queueInk(starwellRim, starwellRim.geometry, 18);
  starwellGroup.add(starwellRim);
  // Seven quartz prisms around the rim — the one signature this landmark
  // carries: a slim collar of pale quartz that reads the dusk, like the
  // crystal fields but carved, never grown. A soft periwinkle emissive that
  // swells as the well breathes.
  const starwellPrisms = [];
  const prismGeo = new THREE.OctahedronGeometry(0.30, 0);
  const prismEmissiveAttr = attachInstanceEmissive(prismGeo, 7);
  const prismInst = new THREE.InstancedMesh(prismGeo, instEmissiveMat, 7);
  prismInst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.72, 0), 2.4);
  prismInst.boundingBox = prismInst.boundingSphere.getBoundingBox(new THREE.Box3());
  starwellGroup.add(prismInst);
  for (let i = 0; i < 7; i++) {
    const az = (i / 7) * Math.PI * 2 + 0.24;
    const prismMat = createInstanceEmissiveProxy(prismEmissiveAttr, i);
    prismMat.setEmissive(0xa8c8ff, 0.40);
    prismInst.setColorAt(i, _instColor.setHex(0x4a5578));
    const prism = new THREE.Object3D();
    prism.scale.set(0.55, 1.85, 0.55);
    prism.position.set(Math.sin(az) * 1.58, 0.72, Math.cos(az) * 1.58);
    prism.rotation.y = az;
    prism.updateMatrix();
    prismInst.setMatrixAt(i, prism.matrix);
    queueInk(prism, prismGeo, 12);
    starwellGroup.add(prism);
    starwellPrisms.push({ mesh: prism, mat: prismMat, phase: i * 1.17 });
  }
  prismInst.instanceMatrix.needsUpdate = true;
  prismInst.instanceColor.needsUpdate = true;
  prismEmissiveAttr.needsUpdate = true;
  // A soft additive halo over the mouth — pale periwinkle, swelling with the
  // proximity glow like the kite's halo, never a held signal.
  const { sprite: starwellHalo, mat: starwellHaloMat } = addHalo(starwellGroup, {
    color: 0x9fc4ff, opacity: 0.10, y: 0.72, size: 2.0,
  });
  // A faint periwinkle rim-veil hugging the dais edge, brightening as the
  // well breathes.
  const { mesh: starwellRimVeil, mat: starwellRimVeilMat } = addRimVeil(starwellGroup, {
    light: mats.light, color: 0xc9b8ff, opacity: 0.12, radius: 3.6, tube: 0.06, segments: 52, y: 0.06,
  });
  // The look burst: a pool of pale star motes that rise out of the pool the
  // moment the surveyor looks in — a transient of light, never a stored hold,
  // animated on the frame clock and hidden once they settle.
  const starwellMotion = {
    seedStep: 3.71, duration: 1.45, durationStep: 0.26, spread: 0.72, sway: 0.42,
    rise: 1.42, riseStep: 0.44, spin: 1.8, spinStep: 0.55,
  };
  const starwellBurst = addMoteBurst(starwellGroup, {
    color: 0xdfe6ff, count: 10, y: 0.62, fall: 0.45,
    size: 1.05, grow: 2.6, opacity: 0.30, flicker: 8.6,
    motion: starwellMotion,
  });
  setLandmarkLayers(starwellGroup);
  landmarkParts.push([starwellGroup, []]);
  group.add(starwellGroup);
  const starwellPulse = addRingPulse(group, STARWELL.x, starwellY, STARWELL.z, { color: 0xc9b8ff, inner: 1.55, outer: 2.05, segs: 52, lift: 0.26, dur: 2.4, grow: 5.6, opacity: 0.30 });
  // Keep the basin and quartz prisms clear of the player's approach — the
  // starwell is a quiet thing to look into, not a walkable corridor.
  blockers.push({ x: STARWELL.x, z: STARWELL.z, r: 1.72 });

  // The starwell reads the air: the quartz prisms and the sky pool shimmer
  // as the player nears — derived, never stored — and the one-shot ring and
  // the star burst rise on the look, never held.
  let starwellGlow = 0;
  let starwellTime = 0;
  const updateStarwell = (dt, shimmer = 0) => {
    starwellPulse.update(dt);
    starwellTime += dt;
    const target = clamp(shimmer, 0, 1);
    starwellGlow = damp(starwellGlow, target, 2.2, dt);
    starwellStarsGroup.visible = starwellGlow > 0.001;
    starwellRimVeilMat.opacity = 0.12 + starwellGlow * 0.40;
    starwellRimMat.emissive.setHex(0xa9c8ff).multiplyScalar(0.28 + starwellGlow * 0.58);
    starwellHaloMat.opacity = 0.10 + starwellGlow * 0.22 + 0.045 * Math.sin(starwellTime * 7.3);
    const haloScale = 2.0 + starwellGlow * 0.55;
    starwellHalo.scale.set(haloScale, haloScale, 1);
    if (starwellStarsGroup.visible) {
      for (let i = 0; i < starwellStars.length; i++) {
        const star = starwellStars[i];
        const op = (0.62 + 0.38 * Math.sin(starwellTime * 5.8 + star.phase)) * (0.70 + starwellGlow * 0.30);
        star.mat.opacity = op;
        starwellStarsBatch.setOpacity(i, op);
      }
      starwellStarsBatch.opacityAttr.needsUpdate = true;
    }
    for (let i = 0; i < starwellPrisms.length; i++) {
      const prism = starwellPrisms[i];
      const phase = starwellTime * 4.4 + prism.phase;
      prism.mat.setEmissive(0xa8c8ff, 0.40 + starwellGlow * 0.62 + 0.08 * Math.sin(phase));
    }
    prismEmissiveAttr.needsUpdate = true;
    starwellBurst.update(dt, starwellTime);
  };
  const pulseStarwell = () => {
    starwellPulse.pulse();
    starwellBurst.pulse();
  };
  const resetStarwell = () => {
    starwellPulse.reset?.();
    starwellGlow = 0;
    starwellTime = 0;
    starwellStarsGroup.visible = false;
    starwellRimVeilMat.opacity = 0.12;
    starwellRimMat.emissive.setHex(0xa9c8ff).multiplyScalar(0.28);
    starwellHaloMat.opacity = 0.10;
    starwellHalo.scale.set(2.0, 2.0, 1);
    for (let i = 0; i < starwellStars.length; i++) {
      starwellStars[i].mat.opacity = 0.85;
      starwellStarsBatch.setOpacity(i, 0.85);
    }
    starwellStarsBatch.opacityAttr.needsUpdate = true;
    for (let i = 0; i < starwellPrisms.length; i++) {
      starwellPrisms[i].mat.setEmissive(0xa8c8ff, 0.40);
    }
    prismEmissiveAttr.needsUpdate = true;
    starwellBurst.reset();
  };

  // --- The Hourglass: a tall glass measuring instrument on the open western
  // plains, the one landmark the frontier never had — a measure of the hours,
  // not of the sun. Set apart from the Sundial on the Signal Ridge (the dial
  // face that reads the sun's bearing), the beacon (the signal spire), the
  // driftstones (stones reading the dust drift) and the Dry Well (a shaft to
  // a dry source): a flared double-bulb glass column on a dark basalt dais, a
  // slim amber stream of sand draining between the two chambers, a dark bronze
  // cap and base and a soft amber halo — the frontier's own clock on the open
  // ground. A derived, never-armed landmark: the sand brightens with the
  // proximity shimmer, the stream ticks on the frame clock, the one-shot ring
  // ripples across the dais and the motes rise on a read — never stored, never
  // reset except for the transient ring and burst.
  const hourglassY = groundHeight(HOURGLASS.x, HOURGLASS.z);
  // Dais plate (merged static props so it shares one draw call) — a thin dark
  // stone disc at ground level, so the instrument stands on the plains rather
  // than floating on top of them.
  pb.cyl(2.6, 3.0, 0.22, 26, mats.dark, HOURGLASS.x, hourglassY + 0.06, HOURGLASS.z, { angle: 60 });
  // The bronze shells — a flared pedestal below the glass and a finial cap
  // above it, both dark bronze inked like every rooted prop, merged into one
  // draw call with the plaza so the whole instrument rides a single static mesh.
  const hourShellMat = mats.base.clone();
  hourShellMat.color.setHex(0x8a6a4a);
  hourShellMat.emissive.setHex(0x2c1d16).multiplyScalar(0.30);
  pb.cyl(0.80, 1.02, 0.30, 16, hourShellMat, HOURGLASS.x, hourglassY + 0.27, HOURGLASS.z, { angle: 40 });
  pb.cyl(1.02, 0.80, 0.30, 16, hourShellMat, HOURGLASS.x, hourglassY + 2.78, HOURGLASS.z, { angle: 40 });
  const hourGroup = new THREE.Group();
  hourGroup.position.set(HOURGLASS.x, hourglassY + 0.42, HOURGLASS.z);
  // The glass column — a slim double bulb with a narrow waist, the one
  // silhouette the whole instrument hangs on. Frosted pale glass, readable
  // from standing distance like the lens.
  const hourGlassMat = new THREE.MeshBasicMaterial({ color: 0xdfe9f5, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const hourLowerBulb = new THREE.Mesh(new THREE.SphereGeometry(0.70, 22, 16), hourGlassMat);
  hourLowerBulb.scale.set(1, 0.86, 1);
  hourLowerBulb.position.y = 0.50;
  hourGroup.add(hourLowerBulb);
  const hourUpperBulb = new THREE.Mesh(new THREE.SphereGeometry(0.70, 22, 16), hourGlassMat);
  hourUpperBulb.scale.set(1, 0.86, 1);
  hourUpperBulb.position.y = 1.86;
  hourGroup.add(hourUpperBulb);
  const hourWaist = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.40, 12), hourGlassMat);
  hourWaist.position.y = 1.27;
  hourGroup.add(hourWaist);
  // The bronze waist collar — a slim metal band at the narrowest point, the
  // instrument's one proud edge.
  const hourCollarMat = mats.base.clone();
  hourCollarMat.color.setHex(0x8a6a4a);
  hourCollarMat.emissive.setHex(0x2c1d16).multiplyScalar(0.34);
  const hourCollar = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.06, 8, 18), hourCollarMat);
  hourCollar.rotation.x = Math.PI / 2;
  hourCollar.position.y = 1.27;
  hourGroup.add(hourCollar);
  queueInk(hourCollar, hourCollar.geometry, 18);
  // The lower sand pile — a flattened amber mound in the bottom chamber.
  const hourSandLowerMat = mats.base.clone();
  hourSandLowerMat.color.setHex(0xe8a94e);
  hourSandLowerMat.emissive.setHex(0xe8a94e).multiplyScalar(0.34);
  const hourSandLower = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.34, 16), hourSandLowerMat);
  hourSandLower.geometry.translate(0, 0.17, 0);
  hourSandLower.position.y = 0.10;
  hourGroup.add(hourSandLower);
  // The upper sand disc — the full chamber that drains through the waist.
  const hourSandUpperMat = mats.base.clone();
  hourSandUpperMat.color.setHex(0xf2c265);
  hourSandUpperMat.emissive.setHex(0xf2c265).multiplyScalar(0.34);
  const hourSandUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.44, 0.30, 18), hourSandUpperMat);
  hourSandUpper.position.y = 1.56;
  hourGroup.add(hourSandUpper);
  // The stream — a slim amber filament threading the waist, the one readable
  // sign the hour is passing. It tics on a slow clock.
  const hourStreamMat = mats.base.clone();
  hourStreamMat.color.setHex(0xffd27e);
  hourStreamMat.emissive.setHex(0xffd27e).multiplyScalar(0.55);
  const hourStream = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.44, 8), hourStreamMat);
  hourStream.position.y = 1.30;
  hourGroup.add(hourStream);
  // A soft additive halo around the glass — warm amber, swelling with the
  // proximity glow like the kite's halo, never a held signal.
  const hourTex = moteTexture();
  const { sprite: hourHalo, mat: hourHaloMat } = addHalo(hourGroup, {
    map: hourTex, color: 0xffb86e, opacity: 0.10, y: 1.28, size: 2.2,
  });
  // A faint rim-veil hugging the dais edge, brightening as the instrument
  // breathes.
  const { mesh: hourRim, mat: hourRimMat } = addRimVeil(hourGroup, {
    light: mats.light, color: 0xffd28a, opacity: 0.12, radius: 2.72, tube: 0.06, segments: 64, y: -0.17,
  });
  // The read burst: a pool of fine amber motes that rise off the bulb the
  // moment the surveyor reads the instrument — a transient of light, never a
  // stored hold, animated on the frame clock and hidden once they settle.
  const hourBurst = addMoteBurst(hourGroup, {
    map: hourTex, color: 0xffd27e, count: 10, y: 0.75, fall: 0.45,
    size: 1.10, grow: 2.6, opacity: 0.30, flicker: 8.6,
    motion: starwellMotion,
  });
  setLandmarkLayers(hourGroup);
  landmarkParts.push([hourGroup, [hourSandLower, hourSandUpper]]);
  group.add(hourGroup);
  const hourPulse = addRingPulse(group, HOURGLASS.x, hourglassY, HOURGLASS.z, { color: 0xffa860, inner: 1.28, outer: 1.82, segs: 56, lift: 0.24, dur: 2.6, grow: 5.4, opacity: 0.32 });
  // Keep the instrument clear of the player's approach — the hourglass is a
  // quiet thing to read, not a walkable corridor.
  blockers.push({ x: HOURGLASS.x, z: HOURGLASS.z, r: 1.60 });

  // The hourglass reads the air: the sand brightens with the proximity
  // shimmer, the stream ticks on the frame clock, the one-shot ring ripples
  // across the dais and the motes rise on a read — derived, never stored.
  let hourGlow = 0;
  let hourTime = 0;
  const updateHourglass = (dt, shimmer = 0) => {
    hourPulse.update(dt);
    hourTime += dt;
    const target = clamp(shimmer, 0, 1);
    hourGlow = damp(hourGlow, target, 2.2, dt);
    // The hour rolls: a slow drain across the chambers, the upper sand thinning
    // as the lower mound grows, so the instrument reads as a thing in motion.
    const drain = 0.5 + 0.5 * Math.sin(hourTime * 0.32);
    hourSandUpper.scale.y = 0.55 + drain * 0.75;
    hourSandLower.scale.y = 1.30 - drain * 0.45;
    hourRimMat.opacity = 0.12 + hourGlow * 0.40;
    hourCollarMat.emissive.setHex(0x2c1d16).multiplyScalar(0.34 + hourGlow * 0.44);
    hourHaloMat.opacity = 0.10 + hourGlow * 0.28 + 0.05 * Math.sin(hourTime * 6.4);
    const haloScale = 2.2 + hourGlow * 0.55;
    hourHalo.scale.set(haloScale, haloScale, 1);
    hourSandLowerMat.emissive.setHex(0xe8a94e).multiplyScalar(0.34 + hourGlow * 0.70 + 0.10 * Math.sin(hourTime * 3.1));
    hourSandUpperMat.emissive.setHex(0xf2c265).multiplyScalar(0.34 + hourGlow * 0.70 + 0.10 * Math.sin(hourTime * 3.1 + 1.4));
    // The stream: a slim filament brightening on a slow tick-beat.
    const beat = Math.pow(Math.max(0, Math.sin(hourTime * 2.3)), 7);
    hourStreamMat.emissive.setHex(0xffd27e).multiplyScalar(0.55 + hourGlow * 0.45 + beat * 0.55);
    hourBurst.update(dt, hourTime);
  };
  const pulseHourglass = () => {
    hourPulse.pulse();
    hourBurst.pulse();
  };
  const resetHourglass = () => {
    hourPulse.reset?.();
    hourGlow = 0;
    hourTime = 0;
    hourSandUpper.scale.y = 1.0;
    hourSandLower.scale.y = 1.0;
    hourRimMat.opacity = 0.12;
    hourCollarMat.emissive.setHex(0x2c1d16).multiplyScalar(0.34);
    hourHaloMat.opacity = 0.10;
    hourHalo.scale.set(2.2, 2.2, 1);
    hourSandLowerMat.emissive.setHex(0xe8a94e).multiplyScalar(0.34);
    hourSandUpperMat.emissive.setHex(0xf2c265).multiplyScalar(0.34);
    hourStreamMat.emissive.setHex(0xffd27e).multiplyScalar(0.55);
    hourBurst.reset();
  };

  // --- The Sage Tree: a lone tall tree on the open western plains — the one
  // full living thing in the world, set apart from the Sunstalk (a small low
  // bloom), the crystal fields (rooted stone) and the beacon (an engineered
  // spire). A thick dark trunk leaning gently, a crown of seven deep-sage
  // foliage blobs on a slim bough, a soft mint halo and a faint mint rim veil,
  // all derived and never stored: the crown breathes with the proximity
  // shimmer, sways on its own clock, and the stir fires a one-shot mint ring
  // with a burst of leaf motes rising off the crown. Distinct from the kite
  // (a thing the wind carries away), the horn (blows the gale) and the harp
  // (reeds the wind plays): the one landmark the plains hold their breath for.
  const sageY = groundHeight(SAGE_TREE.x, SAGE_TREE.z);
  // Root flare (merged static props) — a wide dark disc at ground level so the
  // trunk sits on the plains rather than floating above them.
  const rootFlareMat = mats.base.clone();
  rootFlareMat.color.setHex(0x6d5e7e);
  rootFlareMat.emissive.setHex(0x1c1524).multiplyScalar(0.22);
  pb.cyl(1.45, 2.15, 0.24, 22, rootFlareMat, SAGE_TREE.x, sageY + 0.06, SAGE_TREE.z, { angle: 60 });
  const treeGroup = new THREE.Group();
  treeGroup.position.set(SAGE_TREE.x, sageY + 0.22, SAGE_TREE.z);
  const treeInkMat = new THREE.LineBasicMaterial({ color: 0x1c1410 });
  // The trunk — a thick tapered stem leaning gently off-plumb, the spine of
  // the crown. Dark toon bark, inked like the other rooted props.
  const trunkGeo = new THREE.CylinderGeometry(0.40, 0.92, 5.2, 12);
  trunkGeo.translate(0, 2.6, 0);
  const trunkMat = mats.base.clone();
  trunkMat.color.setHex(0x4f3a2c);
  trunkMat.emissive.setHex(0x120d0a).multiplyScalar(0.28);
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.rotation.z = 0.085;
  queueInk(trunk, trunkGeo, 24, treeInkMat);
  treeGroup.add(trunk);
  // Three bough stubs angled off the upper trunk — the branches the crown
  // hangs on, all seated on the trunk's true lean (the crown sits at x =
  // -sin(0.085) * 5.2 ~= -0.44, not on the plumb axis).
  const boughDirs = [[0.92, 0.32, 2.35], [-0.74, -0.28, 2.95], [0.18, -0.86, 3.55]];
  const boughMat = mats.base.clone();
  boughMat.color.setHex(0x4f3a2c);
  boughMat.emissive.setHex(0x120d0a).multiplyScalar(0.28);
  for (const [bx, bz, by] of boughDirs) {
    const boughGeo = new THREE.CylinderGeometry(0.13, 0.30, 1.7, 7);
    boughGeo.translate(0, 0.85, 0);
    const bough = new THREE.Mesh(boughGeo, boughMat);
    bough.position.set(-0.085 * by, 0.996 * by, 0);
    const dir = new THREE.Vector3(bx, 1.35, bz).normalize();
    bough.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    treeGroup.add(bough);
  }
  // The bough crowns the trunk — the crown pivot hangs on the trunk's true
  // tip, not the plumb axis: the trunk leans 0.085 rad, so its crown sits at
  // x = -sin(0.085) * 5.2 ~= -0.44 and y ~= 5.13. The pivot nods with the wind
  // on its own clock so the crown reads as alive, swaying with the gale.
  const treeCanopy = new THREE.Group();
  treeCanopy.position.set(-0.44, 5.05, 0);
  treeGroup.add(treeCanopy);
  // The crown — seven deep-sage foliage blobs packed in a puffy ellipsoid,
  // one central lobe and six around it. Each blob carries its own mat clone
  // so the proximity shimmer brightens the outer lobes a touch more.
  const canopySpots = [
    { p: [0.0, 1.00, 0.0], s: [2.30, 1.55, 2.10] },
    { p: [2.55, 0.30, 0.45], s: [1.72, 1.18, 1.55] },
    { p: [-2.45, 0.50, -0.55], s: [1.68, 1.15, 1.50] },
    { p: [0.35, 0.16, 2.40], s: [1.55, 1.05, 1.45] },
    { p: [-0.70, 0.26, -2.30], s: [1.50, 1.02, 1.42] },
    { p: [1.55, 0.02, -1.80], s: [1.32, 0.92, 1.28] },
    { p: [-1.75, 0.12, 1.62], s: [1.28, 0.88, 1.24] },
  ];
  const blobGeo = new THREE.SphereGeometry(1, 14, 10);
  const blobEmissiveAttr = attachInstanceEmissive(blobGeo, canopySpots.length);
  const blobInst = new THREE.InstancedMesh(blobGeo, instEmissiveMat, canopySpots.length);
  blobInst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.4, 0), 5.0);
  blobInst.boundingBox = blobInst.boundingSphere.getBoundingBox(new THREE.Box3());
  treeCanopy.add(blobInst);
  const canopyBlobs = [];
  for (let i = 0; i < canopySpots.length; i++) {
    const spot = canopySpots[i];
    const blob = new THREE.Object3D();
    blob.position.set(spot.p[0], spot.p[1], spot.p[2]);
    blob.scale.set(spot.s[0], spot.s[1], spot.s[2]);
    blob.updateMatrix();
    blobInst.setMatrixAt(i, blob.matrix);
    blobInst.setColorAt(i, _instColor.setHex(i === 0 ? 0x4a8a66 : 0x3d7a5a));
    blob.userData.emissiveProxy = createInstanceEmissiveProxy(blobEmissiveAttr, i);
    blob.userData.emissiveProxy.setEmissive(0x1f5a3e, 0.22);
    // A faint inked rim makes each lobe read as a separate puff, not a lump.
    queueInk(blob, blobGeo, 38, treeInkMat);
    blob.userData.phase = i * 1.7;
    treeCanopy.add(blob);
    canopyBlobs.push(blob);
  }
  blobInst.instanceMatrix.needsUpdate = true;
  blobInst.instanceColor.needsUpdate = true;
  blobEmissiveAttr.needsUpdate = true;
  // A soft additive mint halo over the crown — the one light the tree holds,
  // fading with distance like the kites's halo but deeper and ever-breathing.
  const treeTex = moteTexture();
  const { sprite: treeHalo, mat: treeHaloMat } = addHalo(treeGroup, {
    map: treeTex, color: 0x8fe0a8, opacity: 0.08, x: -0.44, y: 6.05, size: 5.6,
  });
  // A faint mint rim veil hugging the root flare, brightening as the crown
  // breathes.
  const { mesh: treeRim, mat: treeRimMat } = addRimVeil(treeGroup, {
    light: mats.light, color: 0x9fe0a8, opacity: 0.12, radius: 2.05, tube: 0.07, segments: 72, y: 0.02,
  });
  // The stir burst: a pool of fine pale-mint leaf motes that rise off the
  // crown the moment the surveyor stirs the tree — a transient of light,
  // never a stored hold, animated on the frame clock and hidden once settled.
  const treeBurst = addMoteBurst(treeGroup, {
    map: treeTex, color: 0xc8f0c0, count: 12, x: -0.44, y: 5.55, fall: 0.5,
    size: 1.15, grow: 2.9, opacity: 0.30, flicker: 8.2,
    motion: {
      seedStep: 2.31, duration: 1.55, durationStep: 0.30, spread: 1.15, sway: 0.72,
      rise: 1.55, riseStep: 0.46, spin: 1.9, spinStep: 0.55,
    },
  });
  setLandmarkLayers(treeGroup);
  landmarkParts.push([treeGroup, [treeCanopy]]);
  group.add(treeGroup);
  const treePulse = addRingPulse(group, SAGE_TREE.x, sageY, SAGE_TREE.z, { color: 0x9fe0a8, inner: 1.9, outer: 2.5, segs: 56, lift: 0.22, dur: 2.8, grow: 4.9, opacity: 0.30 });
  // Keep the trunk and the crown clear of the player's approach — the sage
  // tree is a living thing to rest against, not a walkable corridor.
  blockers.push({ x: SAGE_TREE.x, z: SAGE_TREE.z, r: 1.72 });

  // The tree reads the air: a slow breath through the crown as the player
  // nears — derived, never stored — and the one-shot ring and the leaf burst
  // rise on a stir.
  let treeGlow = 0;
  let treeTime = 0;
  const updateSageTree = (dt, shimmer = 0) => {
    treePulse.update(dt);
    treeTime += dt;
    const target = clamp(shimmer, 0, 1);
    treeGlow = damp(treeGlow, target, 2.2, dt);
    // The crown breathes — a slow scale pulse and a gentle sway on its own
    // clock, so the tree reads as a living thing, never a static prop.
    const breath = 0.5 + 0.5 * Math.sin(treeTime * 1.62);
    const canopyScale = 1 + 0.045 * breath;
    treeCanopy.scale.set(canopyScale, 1 + 0.055 * breath, canopyScale);
    treeCanopy.rotation.z = 0.030 * Math.sin(treeTime * 0.82);
    treeCanopy.rotation.x = 0.024 * Math.sin(treeTime * 0.64 + 1.3);
    for (const blob of canopyBlobs) {
      const phase = treeTime * 3.1 + blob.userData.phase;
      blob.userData.emissiveProxy.setEmissive(0x1f5a3e, 0.22 + treeGlow * 0.85 + 0.10 * Math.sin(phase));
    }
    blobEmissiveAttr.needsUpdate = true;
    treeHaloMat.opacity = 0.08 + treeGlow * 0.20 + 0.04 * Math.sin(treeTime * 6.6);
    const haloScale = 5.6 + treeGlow * 0.95;
    treeHalo.scale.set(haloScale, haloScale, 1);
    treeRimMat.opacity = 0.12 + treeGlow * 0.38;
    treeBurst.update(dt, treeTime);
  };
  const pulseSageTree = () => {
    treePulse.pulse();
    treeBurst.pulse();
  };
  const resetSageTree = () => {
    treePulse.reset?.();
    treeGlow = 0;
    treeTime = 0;
    treeCanopy.scale.set(1, 1, 1);
    treeCanopy.rotation.set(0, 0, 0);
    treeHaloMat.opacity = 0.08;
    treeHalo.scale.set(5.6, 5.6, 1);
    treeRimMat.opacity = 0.12;
    for (const blob of canopyBlobs) {
      blob.userData.emissiveProxy.setEmissive(0x1f5a3e, 0.22);
    }
    blobEmissiveAttr.needsUpdate = true;
    treeBurst.reset();
  };

  // --- The Glowcap Ring: a ring of pale-teal bioluminescent caps around a
  // dark stump on the open western plains — the one landmark the frontier
  // carries a night-light. A dark stump with a moss-cut top, ringed by eight
  // slim glowcap stems whose caps flare with the proximity shimmer, a soft
  // additive teal halo and a faint teal rim veil, all derived and never
  // stored: the caps breathe, the wake fires once and the survey logs it once.
  // Distinct from the Sunstalk (a low bloom), the Sage Tree (a standing
  // crown), the Hearth (a warm fire ring), the Starwell (a basin holding the
  // sky) and the Dust Bell (a bowl of dust): the one landmark that answers
  // with a light of its own. A derived, never-armed landmark: the survey
  // logs the wake once, never reset by the player.
  const glowcapY = groundHeight(GLOWCAP.x, GLOWCAP.z);
  // Dais plate (merged static props) — a thin dark stone disc at ground
  // level, so the ring stands on the plains rather than floating above them.
  pb.cyl(3.5, 3.95, 0.22, 26, mats.dark, GLOWCAP.x, glowcapY + 0.06, GLOWCAP.z, { angle: 60 });
  const glowGroup = new THREE.Group();
  glowGroup.position.set(GLOWCAP.x, glowcapY + 0.15, GLOWCAP.z);
  const glowInkMat = new THREE.LineBasicMaterial({ color: 0x1c2a24 });
  // The stump — a short dark stem with a moss-green cut top, the one rooted
  // thing in the ring. Inked like the other rooted props.
  const stumpGeo = new THREE.CylinderGeometry(0.52, 0.80, 0.72, 14);
  stumpGeo.translate(0, 0.36, 0);
  const stumpMat = mats.dark.clone();
  stumpMat.color.setHex(0x453a30);
  stumpMat.emissive.setHex(0x120d0a).multiplyScalar(0.25);
  const stump = new THREE.Mesh(stumpGeo, stumpMat);
  queueInk(stump, stumpGeo, 24, glowInkMat);
  glowGroup.add(stump);
  const mossMat = mats.plant.clone();
  mossMat.color.setHex(0x3f6b4e);
  mossMat.emissive.setHex(0x14301f).multiplyScalar(0.24);
  const mossGeo = new THREE.SphereGeometry(0.52, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  mossGeo.scale(1, 0.32, 1);
  const moss = new THREE.Mesh(mossGeo, mossMat);
  moss.position.y = 0.72;
  glowGroup.add(moss);
  // The caps — eight slim stems ringed around the stump, each capped with a
  // flattened dome. Each cap carries its own mat clone so the ring reads as
  // a chorus rather than a single tone, and each shimmers on its own clock.
  const caps = [];
  const stemMat = mats.base.clone();
  stemMat.color.setHex(0xbfc9b4);
  stemMat.emissive.setHex(0x2c3a2a).multiplyScalar(0.30);
  const capGeo = new THREE.SphereGeometry(0.55, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const capEmissiveAttr = attachInstanceEmissive(capGeo, 8);
  const capInst = new THREE.InstancedMesh(capGeo, instEmissiveMat, 8);
  capInst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.1, 0), 3.0);
  capInst.boundingBox = capInst.boundingSphere.getBoundingBox(new THREE.Box3());
  glowGroup.add(capInst);
  for (let i = 0; i < 8; i++) {
    const az = (i / 8) * Math.PI * 2 + 0.26;
    const ringR = 1.55 + (i % 2) * 0.40;
    const stemH = 0.62 + (i % 3) * 0.30;
    const sx = Math.sin(az) * ringR;
    const sz = Math.cos(az) * ringR;
    const stemGeo = new THREE.CylinderGeometry(0.055, 0.105, stemH, 7);
    stemGeo.translate(0, stemH / 2, 0);
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.position.set(sx, 0, sz);
    glowGroup.add(stem);
    const capMat = createInstanceEmissiveProxy(capEmissiveAttr, i);
    capMat.setEmissive(0x7fe0c8, 0.34);
    capInst.setColorAt(i, _instColor.setHex(0x2f8a76));
    const cap = new THREE.Object3D();
    cap.scale.set(0.94 + (i % 2) * 0.16, 0.50, 0.94 + (i % 2) * 0.16);
    cap.position.set(sx, stemH, sz);
    cap.rotation.x = Math.cos(az) * 0.14;
    cap.rotation.z = -Math.sin(az) * 0.14;
    cap.updateMatrix();
    capInst.setMatrixAt(i, cap.matrix);
    queueInk(cap, capGeo, 18, glowInkMat);
    glowGroup.add(cap);
    caps.push({ stem, cap, mat: capMat, phase: i * 1.31 });
  }
  capInst.instanceMatrix.needsUpdate = true;
  capInst.instanceColor.needsUpdate = true;
  capEmissiveAttr.needsUpdate = true;
  // A soft additive teal halo over the ring — the one light the frontier
  // carries, fading with distance like the kite's halo but the ring's own
  // night-light, ever-breathing.
  const glowTex = moteTexture();
  const { sprite: glowHalo, mat: glowHaloMat } = addHalo(glowGroup, {
    map: glowTex, color: 0x8ff0d8, opacity: 0.10, y: 1.05, size: 2.35,
  });
  // A faint teal rim veil hugging the dais edge, brightening as the ring
  // breathes.
  const { mesh: glowRim, mat: glowRimMat } = addRimVeil(glowGroup, {
    light: mats.light, color: 0x8ff0d8, opacity: 0.12, radius: 3.62, tube: 0.06, segments: 64, y: 0.06,
  });
  // The wake burst: a pool of fine pale-teal spore motes that rise off the
  // caps the moment the surveyor wakes the ring — a transient of light,
  // never a stored hold, animated on the frame clock and hidden once settled.
  const glowBurst = addMoteBurst(glowGroup, {
    map: glowTex, color: 0xbffbe8, count: 12, y: 1.05, fall: 0.45,
    size: 0.85, grow: 2.4, opacity: 0.30, flicker: 8.8,
    motion: {
      seedStep: 2.71, duration: 1.5, durationStep: 0.27, spread: 0.72, sway: 0.44,
      rise: 1.35, riseStep: 0.46, spin: 1.7, spinStep: 0.55,
    },
  });
  setLandmarkLayers(glowGroup);
  landmarkParts.push([glowGroup, []]);
  group.add(glowGroup);
  const glowPulse = addRingPulse(group, GLOWCAP.x, glowcapY, GLOWCAP.z, { color: 0x8ff0d8, inner: 1.55, outer: 2.05, segs: 52, lift: 0.24, dur: 2.5, grow: 5.2, opacity: 0.32 });
  // Keep the stump and the caps clear of the player's approach — the glowcap
  // ring is a quiet thing to wake, not a walkable corridor.
  blockers.push({ x: GLOWCAP.x, z: GLOWCAP.z, r: 1.9 });

  // The ring reads the air: the caps breathe with proximity — derived, never
  // stored — and the one-shot ring and the spore burst rise on the wake.
  let glowGlow = 0;
  let glowTime = 0;
  const updateGlowcap = (dt, shimmer = 0) => {
    glowPulse.update(dt);
    glowTime += dt;
    const target = clamp(shimmer, 0, 1);
    glowGlow = damp(glowGlow, target, 2.2, dt);
    for (const cap of caps) {
      const phase = glowTime * 3.3 + cap.phase;
      cap.mat.setEmissive(0x7fe0c8, 0.34 + glowGlow * 0.62 + 0.09 * Math.sin(phase));
    }
    capEmissiveAttr.needsUpdate = true;
    glowRimMat.opacity = 0.12 + glowGlow * 0.38;
    glowHaloMat.opacity = 0.10 + glowGlow * 0.24 + 0.045 * Math.sin(glowTime * 6.2);
    const haloScale = 2.35 + glowGlow * 0.55;
    glowHalo.scale.set(haloScale, haloScale, 1);
    glowBurst.update(dt, glowTime);
  };
  const pulseGlowcap = () => {
    glowPulse.pulse();
    glowBurst.pulse();
  };
  const resetGlowcap = () => {
    glowPulse.reset?.();
    glowGlow = 0;
    glowTime = 0;
    glowRimMat.opacity = 0.12;
    glowHaloMat.opacity = 0.10;
    glowHalo.scale.set(2.35, 2.35, 1);
    for (const cap of caps) {
      cap.mat.setEmissive(0x7fe0c8, 0.34);
    }
    capEmissiveAttr.needsUpdate = true;
    glowBurst.reset();
  };

  // --- The Moth Roost: a quiet cedar post on the open western plains,
  // ringed by a low dais, carrying a flat-topped head with eight
  // bioluminescent moths in slow independent orbits — the one landmark the
  // frontier keeps awake in the air, never on the ground. A soft halo and a
  // faint warm rim veil at the base, the moths breathe with the proximity
  // shimmer and the wake fires once as a one-shot ring and a moth flare.
  // Distinct from the Sunstalk (a low bloom), the Sage Tree (a standing
  // crown), the Glowcap Ring (a night-light) and the Survey Kite (an
  // engineered flying thing): the one landmark that is alive in the air.
  // A derived, never-armed landmark: the survey logs the listen once,
  // never stored, never reset by the player.
  const roostY = groundHeight(MOTH_ROOST.x, MOTH_ROOST.z);
  // Dais plate (merged static props) — a thin dark stone disc at ground
  // level, so the post stands on the plains rather than floating above them.
  pb.cyl(2.9, 3.3, 0.22, 26, mats.dark, MOTH_ROOST.x, roostY + 0.06, MOTH_ROOST.z, { angle: 60 });
  const roostGroup = new THREE.Group();
  roostGroup.position.set(MOTH_ROOST.x, roostY + 0.15, MOTH_ROOST.z);
  const roostInkMat = new THREE.LineBasicMaterial({ color: 0x221a12 });
  // The cedar post — a slim tapered trunk. Inked like the other rooted props.
  const roostGeo = new THREE.CylinderGeometry(0.30, 0.44, 2.30, 10);
  roostGeo.translate(0, 1.15, 0);
  const roostMat = mats.dark.clone();
  roostMat.color.setHex(0x4a382a);
  roostMat.emissive.setHex(0x140d08).multiplyScalar(0.28);
  const roostPost = new THREE.Mesh(roostGeo, roostMat);
  queueInk(roostPost, roostGeo, 24, roostInkMat);
  roostGroup.add(roostPost);
  // The head disc — the flat amber pad the moths gather at.
  const roostHeadGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.16, 18);
  const roostHeadMat = mats.base.clone();
  roostHeadMat.color.setHex(0x5c4430);
  roostHeadMat.emissive.setHex(0x3a2a14).multiplyScalar(0.32);
  const roostHead = new THREE.Mesh(roostHeadGeo, roostHeadMat);
  roostHead.position.y = 2.38;
  queueInk(roostHead, roostHeadGeo, 24, roostInkMat);
  roostGroup.add(roostHead);
  // A soft warm halo above the head — the frontier's own evening light.
  const roostHaloTex = moteTexture();
  const { sprite: roostHalo, mat: roostHaloMat } = addHalo(roostGroup, {
    map: roostHaloTex, color: 0xffd9a0, opacity: 0.07, y: 2.56, size: 1.55,
  });
  // A faint warm rim veil hugging the dais edge.
  const { mesh: roostRim, mat: roostRimMat } = addRimVeil(roostGroup, {
    light: mats.light, color: 0xffd9a0, opacity: 0.12, radius: 3.02, tube: 0.06, segments: 64, y: 0.06,
  });
  // The moths — eight living moths drifting in slow independent orbits
  // around the head, each on its own clock: orbit radius, height, angle,
  // speed, phase and wingbeat rate all differ, so the roost reads as a
  // living cloud rather than a chorus. Each moth is a small toon-shaded
  // body with two flapping wing planes — the frontier's own wings, not a
  // shimmer of glow.
  const mothBodyGeo = new THREE.SphereGeometry(0.085, 8, 6);
  mothBodyGeo.scale(1, 0.58, 1.75);
  const mothBodyMat = mats.dark.clone();
  mothBodyMat.color.setHex(0x2a2117);
  mothBodyMat.emissive.setHex(0x3a2a14).multiplyScalar(0.42);
  const wingRGeo = new THREE.PlaneGeometry(0.26, 0.14);
  wingRGeo.rotateX(-Math.PI / 2); // wings lie flat: span along x, chord along z
  wingRGeo.translate(0.13, 0, 0);
  const mothWingMat = mats.base.clone();
  mothWingMat.color.setHex(0xffcf96);
  mothWingMat.emissive.setHex(0x7a5220).multiplyScalar(0.38);
  mothWingMat.side = THREE.DoubleSide;
  const mothBodies = new THREE.InstancedMesh(mothBodyGeo, mothBodyMat, 8);
  const mothWings = new THREE.InstancedMesh(wingRGeo, mothWingMat, 16);
  // Cover the full moth orbit and flare-lift volume so frustum culling never clips animated moths.
  mothBodies.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.55, 0), 2.6);
  mothWings.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.55, 0), 2.6);
  roostGroup.add(mothBodies, mothWings);
  const moths = [];
  for (let i = 0; i < 8; i++) {
    const moth = new THREE.Group();
    moth.userData = {
      orbitR: 0.85 + (i % 4) * 0.30,
      height: 2.18 + (i % 3) * 0.28,
      angle: (i / 8) * Math.PI * 2 + (i % 2) * 0.35,
      speed: 0.30 + (i % 3) * 0.09,
      phase: i * 1.37,
      flap: 7.0 + (i % 4) * 1.3,
      wingL: { rotation: { z: 0 } },
      wingR: { rotation: { z: 0 } },
    };
    moth.scale.setScalar(0.85 + (i % 3) * 0.12);
    roostGroup.add(moth);
    moths.push(moth);
  }
  const mothScratchMat = new THREE.Matrix4();
  const mothWingOffsetMat = new THREE.Matrix4().makeTranslation(0, 0.01, 0);
  const mothWingRotMat = new THREE.Matrix4();
  const mothWingFlipY = new THREE.Matrix4().makeRotationY(Math.PI);
  const syncMothInstances = () => {
    for (let i = 0; i < moths.length; i++) {
      const moth = moths[i];
      const u = moth.userData;
      moth.updateMatrix();
      mothBodies.setMatrixAt(i, moth.matrix);
      mothWingRotMat.makeRotationZ(u.wingR.rotation.z);
      mothScratchMat.multiplyMatrices(moth.matrix, mothWingOffsetMat).multiply(mothWingRotMat);
      mothWings.setMatrixAt(i * 2, mothScratchMat);
      mothWingRotMat.makeRotationZ(u.wingL.rotation.z);
      mothScratchMat.multiplyMatrices(moth.matrix, mothWingOffsetMat).multiply(mothWingRotMat).multiply(mothWingFlipY);
      mothWings.setMatrixAt(i * 2 + 1, mothScratchMat);
    }
    mothBodies.instanceMatrix.needsUpdate = true;
    mothWings.instanceMatrix.needsUpdate = true;
  };
  syncMothInstances();
  setLandmarkLayers(roostGroup);
  landmarkParts.push([roostGroup, []]);
  group.add(roostGroup);
  const roostPulse = addRingPulse(group, MOTH_ROOST.x, roostY, MOTH_ROOST.z, { color: 0xffd9a0, inner: 1.55, outer: 2.05, segs: 52, lift: 0.24, dur: 2.5, grow: 5.2, opacity: 0.32 });
  // Keep the post and the moths clear of the player's approach — a quiet
  // place to listen, not a walkable corridor.
  blockers.push({ x: MOTH_ROOST.x, z: MOTH_ROOST.z, r: 1.9 });

  // The moths breathe with proximity — derived, never stored — and the wake
  // fires once: a ring plus a moth flare that settles on its own clock.
  let roostFlare = 0;
  let roostTime = 0;
  const updateRoost = (dt, shimmer = 0) => {
    roostPulse.update(dt);
    roostTime += dt;
    roostFlare = Math.max(0, roostFlare - dt);
    const target = clamp(shimmer, 0, 1);
    const flareOn = roostFlare > 0;
    const flareBoost = flareOn ? (1.5 + 0.5 * Math.sin(roostTime * 9.4)) : 1;
    for (const moth of moths) {
      const u = moth.userData;
      u.angle += u.speed * dt;
      const drift = Math.sin(roostTime * 0.55 + u.phase) * 0.22;
      const orbitR = u.orbitR + drift;
      const x = Math.sin(u.angle) * orbitR;
      const z = Math.cos(u.angle) * orbitR;
      const y = u.height + Math.sin(roostTime * 0.9 + u.phase * 1.7) * 0.17;
      // Velocity around the orbit, so the moth faces the way it is drifting.
      const vx = Math.cos(u.angle) * orbitR * u.speed;
      const vz = -Math.sin(u.angle) * orbitR * u.speed;
      moth.rotation.y = Math.atan2(vx, vz);
      moth.rotation.z = 0.18 * Math.sin(roostTime * 0.7 + u.phase);
      // The wingbeat: a flapping amplitude that eases down as rest is near,
      // tightening like an autumn moth slowing to roost.
      const readAmp = 0.55 + 0.45 * target;
      const flapA = Math.sin(roostTime * u.flap + u.phase) * 0.80 * readAmp * flareBoost;
      u.wingR.rotation.z = flapA;
      u.wingL.rotation.z = -flapA;
      const flareLift = flareOn ? 0.22 : 0;
      moth.position.set(x, y + flareLift, z);
    }
    syncMothInstances();
    roostRimMat.opacity = 0.12 + target * 0.30;
    roostHaloMat.opacity = 0.07 + target * 0.17 + 0.030 * Math.sin(roostTime * 2.6);
    const haloScale = 1.55 + target * 0.30;
    roostHalo.scale.set(haloScale, haloScale, 1);
  };
  const pulseRoost = () => {
    roostPulse.pulse();
    roostFlare = 1.1;
  };
  const resetRoost = () => {
    roostPulse.reset?.();
    roostTime = 0;
    roostFlare = 0;
    roostRimMat.opacity = 0.12;
    roostHaloMat.opacity = 0.07;
    roostHalo.scale.set(1.55, 1.55, 1);
    for (const moth of moths) {
      moth.rotation.z = 0;
      moth.userData.wingL.rotation.z = 0;
      moth.userData.wingR.rotation.z = 0;
    }
    syncMothInstances();
  };

  // --- The Compass: a slim granite post carrying a brass compass head on
  // the open western rim, out past the Hollow Spire — the far west's own way
  // home. The needle always chases the bearing from the player back to the
  // Outpost, so the instrument is alive wherever the player walks, not just
  // at the landmark. A soft brass halo and a faint warm rim veil at the base,
  // the read fires once as a one-shot ring. Distinct from the Hollow Spire
  // (a derelict signal tower), the Driftstones (a ring of nine stones) and the
  // Dusk Gate (a standing-stone passage): a compass, not a waymark — the one
  // landmark whose whole point is direction. A derived, never-armed landmark:
  // the needle sways with the player's position, the survey logs the read
  // once, never stored.
  const compassY = groundHeight(COMPASS.x, COMPASS.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin dark stone disc at ground level, so the post stands on the plains
  // rather than floating above them.
  pb.cyl(2.45, 2.85, 0.26, 22, mats.dark, COMPASS.x, compassY + 0.09, COMPASS.z, { angle: 60 });
  const compassGroup = new THREE.Group();
  compassGroup.position.set(COMPASS.x, compassY + 0.20, COMPASS.z);
  const compassInkMat = new THREE.LineBasicMaterial({ color: 0x241a12 });
  // The granite post — a slim tapered stone column. Inked like the other
  // rooted props.
  const compassPostGeo = new THREE.CylinderGeometry(0.30, 0.46, 2.90, 12);
  compassPostGeo.translate(0, 1.45, 0);
  const compassPostMat = mats.dark.clone();
  compassPostMat.color.setHex(0x4c4458);
  compassPostMat.emissive.setHex(0x17121c).multiplyScalar(0.30);
  const compassPost = new THREE.Mesh(compassPostGeo, compassPostMat);
  queueInk(compassPost, compassPostGeo, 24, compassInkMat);
  compassGroup.add(compassPost);
  // A brass collar band at the foot of the post — the instrument's fitting.
  const compassCollarGeo = new THREE.CylinderGeometry(0.54, 0.62, 0.36, 14);
  compassCollarGeo.translate(0, 0.30, 0);
  const compassCollarMat = mats.base.clone();
  compassCollarMat.color.setHex(0x8a6a3c);
  compassCollarMat.emissive.setHex(0x4a3412).multiplyScalar(0.32);
  const compassCollar = new THREE.Mesh(compassCollarGeo, compassCollarMat);
  compassGroup.add(compassCollar);
  // The compass head — a slim brass disc with a dark mount at its foot,
  // carrying the needle above it.
  const compassMountGeo = new THREE.CylinderGeometry(0.34, 0.42, 0.16, 12);
  compassMountGeo.translate(0, 2.98, 0);
  const compassMountMat = mats.dark.clone();
  compassMountMat.color.setHex(0x2f2a38);
  const compassMount = new THREE.Mesh(compassMountGeo, compassMountMat);
  compassGroup.add(compassMount);
  const compassHeadGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.12, 22);
  compassHeadGeo.translate(0, 3.10, 0);
  const compassHeadMat = mats.base.clone();
  compassHeadMat.color.setHex(0xbf8f4e);
  compassHeadMat.emissive.setHex(0x40280c).multiplyScalar(0.30);
  const compassHead = new THREE.Mesh(compassHeadGeo, compassHeadMat);
  queueInk(compassHead, compassHeadGeo, 24, compassInkMat);
  compassGroup.add(compassHead);
  // A brass bezel ring hugging the head's rim — the instrument's own fitting.
  const bezelGeo = new THREE.TorusGeometry(0.62, 0.055, 6, 28);
  bezelGeo.rotateX(Math.PI / 2);
  bezelGeo.translate(0, 3.16, 0);
  const bezelMat = mats.base.clone();
  bezelMat.color.setHex(0xcaa25c);
  bezelMat.emissive.setHex(0x40280c).multiplyScalar(0.42);
  const bezel = new THREE.Mesh(bezelGeo, bezelMat);
  compassGroup.add(bezel);
  // The needle — a slim brass blade with a pointed north tip, floating just
  // above the head and always sweeping onto the bearing home.
  const needleGroup = new THREE.Group();
  needleGroup.position.set(0, 3.28, 0);
  // A slim brass blade that protrudes past the head's rim — like a compass
  // gnomon — so it reads from every angle, not just from above.
  const needleBladeGeo = new THREE.BoxGeometry(0.11, 0.07, 1.30);
  needleBladeGeo.translate(0, 0, 0.55); // spans -0.10 to +1.20
  const needleMat = mats.base.clone();
  needleMat.color.setHex(0xe6b96a);
  needleMat.emissive.setHex(0x5a3a10).multiplyScalar(0.55);
  const needleBlade = new THREE.Mesh(needleBladeGeo, needleMat);
  const needleTipGeo = new THREE.ConeGeometry(0.10, 0.28, 6);
  needleTipGeo.rotateX(Math.PI / 2); // cone tip along +Z
  needleTipGeo.translate(0, 0, 1.20 + 0.14);
  const needleTip = new THREE.Mesh(needleTipGeo, mats.lightWarm);
  needleGroup.add(needleBlade, needleTip);
  compassGroup.add(needleGroup);
  // A soft brass halo above the head — the frontier's own way home.
  const compassHaloTex = moteTexture();
  const { sprite: compassHalo, mat: compassHaloMat } = addHalo(compassGroup, {
    map: compassHaloTex, color: 0xe8b46a, opacity: 0.09, y: 3.46, size: 1.32,
  });
  // A faint warm rim veil hugging the dais edge.
  const { mesh: compassRim, mat: compassRimMat } = addRimVeil(compassGroup, {
    light: mats.light, color: 0xd9a05a, opacity: 0.12, radius: 2.62, tube: 0.06, segments: 46, y: 0.08,
  });
  setLandmarkLayers(compassGroup);
  landmarkParts.push([compassGroup, [needleGroup]]);
  group.add(compassGroup);
  const compassPulse = addRingPulse(group, COMPASS.x, compassY, COMPASS.z, { color: 0xd9a05a, inner: 1.55, outer: 2.05, segs: 52, lift: 0.24, dur: 2.5, grow: 5.2, opacity: 0.32 });
  // Keep the post and the head clear of the player's approach — a quiet
  // place to read the bearing, not a walkable corridor.
  blockers.push({ x: COMPASS.x, z: COMPASS.z, r: 1.9 });

  // The needle breathes with proximity — derived, never stored — and the read
  // fires once: a ring plus a flare that settles on its own clock.
  let compassFlare = 0;
  let compassTime = 0;
  const updateCompass = (dt, shimmer = 0, player = null) => {
    compassPulse.update(dt);
    compassTime += dt;
    compassFlare = Math.max(0, compassFlare - dt);
    const target = clamp(shimmer, 0, 1);
    const flareOn = compassFlare > 0;
    // The needle always chases the bearing from where the player stands
    // back to the Outpost (0, 0) — the landmark's whole point.
    let homeBearing = 0.9;
    if (player && Number.isFinite(player.x) && Number.isFinite(player.z)) {
      const dx = 0 - player.x;
      const dz = 0 - player.z;
      if (Math.hypot(dx, dz) > 0.01) homeBearing = Math.atan2(dx, dz);
    }
    // A slow resting sway, tightening when the read fires — like a needle
    // settling home onto its bearing.
    const sway = (flareOn ? 0.02 : 0.08) * Math.sin(compassTime * 0.9 + 0.6) + 0.05 * Math.sin(compassTime * 0.31);
    const want = homeBearing + sway;
    const cur = needleGroup.rotation.y;
    let diff = want - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    needleGroup.rotation.y = cur + diff * Math.min(1, dt * 1.9);
    compassRimMat.opacity = 0.12 + target * 0.32;
    compassHaloMat.opacity = 0.09 + target * 0.20 + 0.030 * Math.sin(compassTime * 2.6);
    const haloScale = 1.32 + target * 0.30;
    compassHalo.scale.set(haloScale, haloScale, 1);
  };
  const pulseCompass = () => {
    compassPulse.pulse();
    compassFlare = 1.1;
  };
  const resetCompass = () => {
    compassPulse.reset?.();
    compassTime = 0;
    compassFlare = 0;
    compassRimMat.opacity = 0.12;
    compassHaloMat.opacity = 0.09;
    compassHalo.scale.set(1.32, 1.32, 1);
  };

  // --- The Orrery: a small mechanical planetarium on the open western plains,
  // out past the Survey Kite — the frontier's own small sky. A slim granite
  // pillar carrying a brass head, a faint warm sun bead at its heart and
  // three toon-shaded planets on slim arms that sweep around it, each planet
  // at its own speed and phase, so the instrument is alive wherever the
  // player walks, not just at the landmark. A soft warm halo and a faint
  // amber rim veil at the base, the read fires once as a one-shot ring.
  // Distinct from the Compass (a needle that points), the Hourglass (a
  // clock), the Starwell (a pool holding the sky) and the Sage Tree (a
  // crown holding shade): the one landmark that keeps its own little world
  // in the air. A derived, never-armed landmark: the arms orbit on their
  // own clock, the read fires once and the survey logs it once, never stored.
  const orreryY = groundHeight(ORRERY.x, ORRERY.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin dark stone disc at ground level, so the pillar stands on the plains
  // rather than floating above them.
  pb.cyl(2.45, 2.85, 0.26, 22, mats.dark, ORRERY.x, orreryY + 0.09, ORRERY.z, { angle: 60 });
  const orreryGroup = new THREE.Group();
  orreryGroup.position.set(ORRERY.x, orreryY + 0.20, ORRERY.z);
  const orreryInkMat = new THREE.LineBasicMaterial({ color: 0x241a12 });
  // The granite pillar — a slim tapered stone column. Inked like the other
  // rooted props.
  const orreryPostGeo = new THREE.CylinderGeometry(0.30, 0.46, 2.30, 12);
  orreryPostGeo.translate(0, 1.15, 0);
  const orreryPostMat = mats.dark.clone();
  orreryPostMat.color.setHex(0x4c4458);
  orreryPostMat.emissive.setHex(0x17121c).multiplyScalar(0.30);
  const orreryPost = new THREE.Mesh(orreryPostGeo, orreryPostMat);
  queueInk(orreryPost, orreryPostGeo, 24, orreryInkMat);
  orreryGroup.add(orreryPost);
  // A brass collar band at the foot of the pillar — the instrument's fitting.
  const orreryCollarGeo = new THREE.CylinderGeometry(0.54, 0.62, 0.36, 14);
  orreryCollarGeo.translate(0, 0.30, 0);
  const orreryCollarMat = mats.base.clone();
  orreryCollarMat.color.setHex(0x8a6a3c);
  orreryCollarMat.emissive.setHex(0x4a3412).multiplyScalar(0.32);
  const orreryCollar = new THREE.Mesh(orreryCollarGeo, orreryCollarMat);
  orreryGroup.add(orreryCollar);
  // The brass head — a slim equator plate carrying the sun bead above it.
  const orreryHeadGeo = new THREE.CylinderGeometry(0.70, 0.70, 0.12, 22);
  orreryHeadGeo.translate(0, 2.36, 0);
  const orreryHeadMat = mats.base.clone();
  orreryHeadMat.color.setHex(0xbf8f4e);
  orreryHeadMat.emissive.setHex(0x40280c).multiplyScalar(0.30);
  const orreryHead = new THREE.Mesh(orreryHeadGeo, orreryHeadMat);
  queueInk(orreryHead, orreryHeadGeo, 24, orreryInkMat);
  orreryGroup.add(orreryHead);
  // A brass bezel ring hugging the head's rim — the instrument's own fitting.
  const orreryBezelGeo = new THREE.TorusGeometry(0.70, 0.055, 6, 28);
  orreryBezelGeo.rotateX(Math.PI / 2);
  orreryBezelGeo.translate(0, 2.42, 0);
  const orreryBezelMat = mats.base.clone();
  orreryBezelMat.color.setHex(0xcaa25c);
  orreryBezelMat.emissive.setHex(0x40280c).multiplyScalar(0.42);
  const orreryBezel = new THREE.Mesh(orreryBezelGeo, orreryBezelMat);
  orreryGroup.add(orreryBezel);
  // The sun bead — a small warm sphere at the heart of the instrument,
  // mounted just above the head and always lit.
  const orrerySunGeo = new THREE.SphereGeometry(0.20, 16, 12);
  orrerySunGeo.translate(0, 2.66, 0);
  const orrerySunMat = mats.base.clone();
  orrerySunMat.color.setHex(0xffd9a0);
  orrerySunMat.emissive.setHex(0xffb45c).multiplyScalar(0.55);
  const orrerySun = new THREE.Mesh(orrerySunGeo, orrerySunMat);
  orreryGroup.add(orrerySun);
  // A soft warm halo above the sun — the frontier's own small sky.
  const orreryHaloTex = moteTexture();
  const { sprite: orreryHalo, mat: orreryHaloMat } = addHalo(orreryGroup, {
    map: orreryHaloTex, color: 0xffcf8a, opacity: 0.10, y: 2.82, size: 1.25,
  });
  // A faint warm rim veil hugging the dais edge.
  const { mesh: orreryRim, mat: orreryRimMat } = addRimVeil(orreryGroup, {
    light: mats.light, color: 0xe0b06a, opacity: 0.12, radius: 2.62, tube: 0.06, segments: 46, y: 0.08,
  });
  // Three planet arms — each a slim brass rod from the sun bead out to a
  // toon-shaded world of its own, on its own speed, phase and tilt, so the
  // instrument reads as a living solar system rather than a clock.
  const armRodGeo = new THREE.BoxGeometry(1.55, 0.05, 0.05);
  armRodGeo.translate(0.85, 0, 0); // spans 0.075 to 1.625 from the sun bead
  const armRodMat = mats.base.clone();
  armRodMat.color.setHex(0xe6b96a);
  armRodMat.emissive.setHex(0x5a3a10).multiplyScalar(0.50);
  const planetSpecs = [
    { r: 0.13, orbit: 1.18, speed: 0.55, phase: 0.0, tilt: 0.10, color: 0x6ee7d8, emissive: 0x1a5a4c, y: 0 },
    { r: 0.16, orbit: 1.42, speed: 0.36, phase: 2.1, tilt: -0.07, color: 0xc9a8ff, emissive: 0x3a2560, y: 0.06 },
    { r: 0.19, orbit: 1.66, speed: 0.26, phase: 4.2, tilt: 0.05, color: 0xffb066, emissive: 0x6a3410, y: -0.05 },
  ];
  const armRods = new THREE.InstancedMesh(armRodGeo, armRodMat, planetSpecs.length);
  const orrerySphere = new THREE.Sphere(new THREE.Vector3(0, 2.66, 0), 2.1);
  const orreryBox = orrerySphere.getBoundingBox(new THREE.Box3());
  armRods.boundingSphere = orrerySphere.clone();
  armRods.boundingBox = orreryBox.clone();
  const planetGeo = new THREE.SphereGeometry(1, 14, 10);
  const planetEmissiveAttr = attachInstanceEmissive(planetGeo, planetSpecs.length);
  const orreryPlanets = new THREE.InstancedMesh(planetGeo, instEmissiveMat, planetSpecs.length);
  orreryPlanets.boundingSphere = orrerySphere.clone();
  orreryPlanets.boundingBox = orreryBox.clone();
  // Tiny planets (r = 0.13..0.19 < minOutlineRadius 0.35) stay on layer 1 so
  // they render in sceneRT without picking up normal/depth outlines.
  orreryPlanets.layers.set(1);
  orreryPlanets.userData.keepLayer = true;
  orreryGroup.add(armRods, orreryPlanets);
  const arms = [];
  for (let i = 0; i < planetSpecs.length; i++) {
    const spec = planetSpecs[i];
    const arm = new THREE.Group();
    arm.position.set(0, 2.66 + spec.y, 0);
    arm.rotation.x = spec.tilt;
    arm.rotation.y = spec.phase;
    const rod = new THREE.Object3D();
    // The rod spans 0.075..1.625 from the sun bead; scale so the tip lands
    // exactly on the planet's own orbit radius.
    rod.scale.x = spec.orbit / 1.625;
    rod.updateMatrix();
    arm.add(rod);
    const planet = new THREE.Object3D();
    planet.position.set(spec.orbit, 0, 0);
    planet.scale.setScalar(spec.r);
    planet.updateMatrix();
    arm.add(planet);
    orreryPlanets.setColorAt(i, _instColor.setHex(spec.color));
    _instColor.setHex(spec.emissive).multiplyScalar(0.55);
    planetEmissiveAttr.setXYZ(i, _instColor.r, _instColor.g, _instColor.b);
    arm.userData = { speed: spec.speed, phase: spec.phase, tilt: spec.tilt, angle: spec.phase, startAngle: spec.phase, rod, planet };
    orreryGroup.add(arm);
    arms.push(arm);
  }
  orreryPlanets.instanceColor.needsUpdate = true;
  planetEmissiveAttr.needsUpdate = true;
  const orreryScratchMat = new THREE.Matrix4();
  const syncOrreryInstances = () => {
    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      arm.updateMatrix();
      orreryScratchMat.multiplyMatrices(arm.matrix, arm.userData.rod.matrix);
      armRods.setMatrixAt(i, orreryScratchMat);
      orreryScratchMat.multiplyMatrices(arm.matrix, arm.userData.planet.matrix);
      orreryPlanets.setMatrixAt(i, orreryScratchMat);
    }
    armRods.instanceMatrix.needsUpdate = true;
    orreryPlanets.instanceMatrix.needsUpdate = true;
  };
  syncOrreryInstances();
  setLandmarkLayers(orreryGroup);
  landmarkParts.push([orreryGroup, []]);
  group.add(orreryGroup);
  const orreryPulse = addRingPulse(group, ORRERY.x, orreryY, ORRERY.z, { color: 0xe0b06a, inner: 1.55, outer: 2.05, segs: 52, lift: 0.24, dur: 2.5, grow: 5.2, opacity: 0.32 });
  // Clear the tilted orbits but leave room to fly beneath the canopy.
  blockers.push({ x: ORRERY.x, z: ORRERY.z, r: 1.9, y1: orreryY + 3.3 });

  // The arms orbit on their own clock — derived, never stored — and the read
  // fires once: a ring plus a flare that settles on its own clock.
  let orreryFlare = 0;
  let orreryTime = 0;
  const updateOrrery = (dt, shimmer = 0) => {
    orreryPulse.update(dt);
    orreryTime += dt;
    orreryFlare = Math.max(0, orreryFlare - dt);
    const target = clamp(shimmer, 0, 1);
    const flareOn = orreryFlare > 0;
    // The arms always orbit; the read gives the system a turn around, so the
    // instrument visibly spins up and then lets the orbit ease back down.
    const spin = flareOn ? 6.0 : 1.0;
    for (const arm of arms) {
      const u = arm.userData;
      u.angle += u.speed * spin * dt;
      arm.rotation.y = u.angle;
      arm.rotation.x = u.tilt + Math.sin(orreryTime * 0.42 + u.phase) * 0.05;
    }
    syncOrreryInstances();
    const haloScale = 1.25 + target * 0.34;
    orreryHalo.scale.set(haloScale, haloScale, 1);
    orreryRimMat.opacity = 0.12 + target * 0.30;
    orreryHaloMat.opacity = 0.10 + target * 0.20 + 0.028 * Math.sin(orreryTime * 2.3);
    orrerySunMat.emissive.setHex(0xffb45c).multiplyScalar(0.55 + target * 0.45 + (flareOn ? 0.55 : 0));
  };
  const pulseOrrery = () => {
    orreryPulse.pulse();
    orreryFlare = 1.1;
  };
  const resetOrrery = () => {
    orreryPulse.reset?.();
    orreryTime = 0;
    orreryFlare = 0;
    orreryRimMat.opacity = 0.12;
    orreryHaloMat.opacity = 0.10;
    orreryHalo.scale.set(1.25, 1.25, 1);
    orrerySunMat.emissive.setHex(0xffb45c).multiplyScalar(0.55);
    for (const arm of arms) {
      const u = arm.userData;
      u.angle = u.startAngle;
      arm.rotation.y = u.startAngle;
      arm.rotation.x = u.tilt;
    }
    syncOrreryInstances();
  };

  // --- Lantern Post: a tall night lamp on the far western plains, out past
  // the Hollow Spire and the Compass — the one landmark that holds a light
  // up in the air. A slender granite post carrying a brass lantern cage; the
  // lamp breathes with proximity and flickers on its own clock, and the read
  // fires once. A derived, never-armed landmark: the survey logs it once,
  // never stored, never reset by the player. Set apart from the Wayside
  // Shelter (a small lantern at its foot), the Hearth (a fire ring on the
  // ground) and the Glowcap Ring (a wide ring of low caps): the one landmark
  // that keeps the frontier's own lamp lit for the night.
  const lanternY = groundHeight(LANTERN_POST.x, LANTERN_POST.z);
  // Dais plate (merged into the static props so it shares one draw call) — a
  // thin dark stone disc at ground level, so the post stands on the plains.
  pb.cyl(2.45, 2.85, 0.26, 22, mats.dark, LANTERN_POST.x, lanternY + 0.09, LANTERN_POST.z, { angle: 60 });
  const lampGroup = new THREE.Group();
  lampGroup.position.set(LANTERN_POST.x, lanternY + 0.20, LANTERN_POST.z);
  const lampInkMat = new THREE.LineBasicMaterial({ color: 0x241a12 });
  // The granite post — a slim tapered column.
  const lampPostGeo = new THREE.CylinderGeometry(0.20, 0.34, 3.30, 12);
  lampPostGeo.translate(0, 1.65, 0);
  const lampPostMat = mats.dark.clone();
  lampPostMat.color.setHex(0x463a50);
  lampPostMat.emissive.setHex(0x161021).multiplyScalar(0.30);
  const lampPost = new THREE.Mesh(lampPostGeo, lampPostMat);
  queueInk(lampPost, lampPostGeo, 24, lampInkMat);
  lampGroup.add(lampPost);
  // A brass collar band at the foot of the post — the lamp's own fitting.
  const lampCollarGeo = new THREE.CylinderGeometry(0.42, 0.54, 0.34, 14);
  lampCollarGeo.translate(0, 0.27, 0);
  const lampCollarMat = mats.base.clone();
  lampCollarMat.color.setHex(0x8a6a3c);
  lampCollarMat.emissive.setHex(0x4a3412).multiplyScalar(0.32);
  const lampCollar = new THREE.Mesh(lampCollarGeo, lampCollarMat);
  lampGroup.add(lampCollar);
  // The lantern head — a brass foot ring, a toon-glass cage, a brass cap cone
  // and a tiny brass finial, carrying the lamp high above the open ground.
  const lampBaseGeo = new THREE.CylinderGeometry(0.34, 0.36, 0.08, 14);
  lampBaseGeo.translate(0, 3.36, 0);
  const lampBaseMat = mats.base.clone();
  lampBaseMat.color.setHex(0xcaa25c);
  lampBaseMat.emissive.setHex(0x40280c).multiplyScalar(0.42);
  const lampBase = new THREE.Mesh(lampBaseGeo, lampBaseMat);
  lampGroup.add(lampBase);
  const lampCageGeo = new THREE.CylinderGeometry(0.24, 0.32, 0.46, 10);
  lampCageGeo.translate(0, 3.63, 0);
  const lampGlassMat = mats.base.clone();
  lampGlassMat.color.setHex(0xffd9a0);
  lampGlassMat.emissive.setHex(0xffb45c).multiplyScalar(0.55);
  const lampCage = new THREE.Mesh(lampCageGeo, lampGlassMat);
  queueInk(lampCage, lampCageGeo, 20, lampInkMat);
  lampGroup.add(lampCage);
  const lampCapGeo = new THREE.ConeGeometry(0.30, 0.24, 10);
  lampCapGeo.translate(0, 3.97, 0);
  const lampCapMat = mats.base.clone();
  lampCapMat.color.setHex(0xcaa25c);
  lampCapMat.emissive.setHex(0x40280c).multiplyScalar(0.46);
  const lampCap = new THREE.Mesh(lampCapGeo, lampCapMat);
  lampGroup.add(lampCap);
  const lampFinialGeo = new THREE.SphereGeometry(0.075, 8, 6);
  lampFinialGeo.translate(0, 4.11, 0);
  const lampFinialMat = mats.base.clone();
  lampFinialMat.color.setHex(0xe6b96a);
  lampFinialMat.emissive.setHex(0x5a3a10).multiplyScalar(0.55);
  const lampFinial = new THREE.Mesh(lampFinialGeo, lampFinialMat);
  lampGroup.add(lampFinial);
  // A soft warm halo above the cage — the frontier's own night lamp.
  const lampHaloTex = moteTexture();
  const { sprite: lampHalo, mat: lampHaloMat } = addHalo(lampGroup, {
    map: lampHaloTex, color: 0xffcf8a, opacity: 0.14, y: 3.66, size: 1.55,
  });
  // A faint warm rim veil hugging the dais edge.
  const { mesh: lampRim, mat: lampRimMat } = addRimVeil(lampGroup, {
    light: mats.light, color: 0xe0b06a, opacity: 0.12, radius: 2.62, tube: 0.06, segments: 46, y: 0.08,
  });
  setLandmarkLayers(lampGroup);
  landmarkParts.push([lampGroup, []]);
  group.add(lampGroup);
  const lampPulse = addRingPulse(group, LANTERN_POST.x, lanternY, LANTERN_POST.z, { color: 0xe0b06a, inner: 1.55, outer: 2.05, segs: 52, lift: 0.24, dur: 2.5, grow: 5.2, opacity: 0.32 });
  // Keep the post clear of the player's approach — a quiet place to read the lamp.
  blockers.push({ x: LANTERN_POST.x, z: LANTERN_POST.z, r: 1.9 });

  // The lamp burns on its own clock — derived, never stored — and the read
  // fires once: a ring plus a flare that settles on its own clock.
  let lampFlare = 0;
  let lampTime = 0;
  const updateLamp = (dt, shimmer = 0) => {
    lampPulse.update(dt);
    lampTime += dt;
    lampFlare = Math.max(0, lampFlare - dt);
    const target = clamp(shimmer, 0, 1);
    const flareOn = lampFlare > 0;
    // A gentle double-frequency flicker that vanishes at t=0, so a fresh
    // reset reads exactly as the rest state.
    const flicker = Math.max(0, Math.sin(lampTime * 7.3) * 0.10 + Math.sin(lampTime * 13.7) * 0.05);
    const haloScale = 1.55 + target * 0.30 + (flareOn ? 0.40 : 0) + flicker * 0.22;
    lampHaloMat.opacity = 0.14 + target * 0.18 + (flareOn ? 0.30 : 0) + flicker * 0.5;
    lampHalo.scale.set(haloScale, haloScale, 1);
    lampRimMat.opacity = 0.12 + target * 0.30;
    lampGlassMat.emissive.setHex(0xffb45c).multiplyScalar(0.55 + target * 0.40 + (flareOn ? 0.55 : 0) + flicker * 0.55);
  };
  const pulseLamp = () => {
    lampPulse.pulse();
    lampFlare = 1.0;
  };
  const resetLamp = () => {
    lampPulse.reset?.();
    lampTime = 0;
    lampFlare = 0;
    lampRimMat.opacity = 0.12;
    lampHaloMat.opacity = 0.14;
    lampHalo.scale.set(1.55, 1.55, 1);
    lampGlassMat.emissive.setHex(0xffb45c).multiplyScalar(0.55);
  };

  // --- Chime Tree: a wind-worn hardwood tree on the far open western plains
  // — the frontier's own music. A slim leaning trunk carrying a flat-topped
  // bough under which seven quartz chimes hang — one per wind note — swinging
  // with the gale and the proximity shimmer. A derived, never-armed landmark:
  // the chimes swing on their own clock, the read fires once and the survey
  // logs it once, never stored, never reset by the player. Set apart from the
  // Sage Tree (a crown of living leaves), the Moth Roost (living wings), the
  // Windharp (reeds the wind plays) and the Glowcap Ring (a night-light): the
  // one landmark the plains chime for.
  const chimeY = groundHeight(CHIME_TREE.x, CHIME_TREE.z);
  // Root flare (merged static props) — a wide dark disc at ground level so the
  // trunk sits on the plains rather than floating above them.
  pb.cyl(1.95, 2.45, 0.26, 24, mats.dark, CHIME_TREE.x, chimeY + 0.09, CHIME_TREE.z, { angle: 60 });
  const chimeGroup = new THREE.Group();
  chimeGroup.position.set(CHIME_TREE.x, chimeY + 0.20, CHIME_TREE.z);
  const chimeInkMat = new THREE.LineBasicMaterial({ color: 0x1c1410 });
  // The trunk — a thick tapered stem leaning gently off-plumb, the spine of
  // the crown. A dark toon hardwood, inked like the other rooted props.
  const chimeTrunkGeo = new THREE.CylinderGeometry(0.26, 0.62, 3.55, 12);
  chimeTrunkGeo.translate(0, 1.775, 0);
  const chimeTrunkMat = mats.base.clone();
  chimeTrunkMat.color.setHex(0x4a3226);
  chimeTrunkMat.emissive.setHex(0x140e08).multiplyScalar(0.26);
  const chimeTrunk = new THREE.Mesh(chimeTrunkGeo, chimeTrunkMat);
  chimeTrunk.rotation.z = 0.10;
  queueInk(chimeTrunk, chimeTrunkGeo, 24, chimeInkMat);
  chimeGroup.add(chimeTrunk);
  // A brass collar band at the foot of the trunk — the tree's own fitting.
  const chimeCollarGeo = new THREE.CylinderGeometry(0.52, 0.66, 0.30, 16);
  chimeCollarGeo.translate(0, 0.32, 0);
  const chimeCollarMat = mats.base.clone();
  chimeCollarMat.color.setHex(0x8a6a3c);
  chimeCollarMat.emissive.setHex(0x4a3412).multiplyScalar(0.30);
  const chimeCollar = new THREE.Mesh(chimeCollarGeo, chimeCollarMat);
  chimeGroup.add(chimeCollar);
  // The crown — a flat-topped bough slab riding the trunk's true lean, its
  // underside carrying a ring of seven sockets, one chime per wind note.
  const crownX = -Math.sin(0.10) * 3.55;
  const crownY = Math.cos(0.10) * 3.55;
  const crownGroup = new THREE.Group();
  crownGroup.position.set(crownX, crownY + 0.05, 0);
  crownGroup.rotation.z = 0.10;
  const chimeCrownGeo = new THREE.CylinderGeometry(0.36, 1.34, 0.36, 18);
  chimeCrownGeo.translate(0, 0.21, 0);
  const chimeCrownMat = mats.base.clone();
  chimeCrownMat.color.setHex(0x3a2c22);
  chimeCrownMat.emissive.setHex(0x140e0a).multiplyScalar(0.28);
  const chimeCrown = new THREE.Mesh(chimeCrownGeo, chimeCrownMat);
  queueInk(chimeCrown, chimeCrownGeo, 24, chimeInkMat);
  crownGroup.add(chimeCrown);
  // Seven slim quartz chimes hanging from the crown's underside on short dark
  // pins — one per wind note. Each chime rides its own pivot group, so the
  // swing pivots at the pin like a real pendulum instead of rotating about
  // the chime's centre, and its own frequency and phase so the sway never
  // reads as a single rigid tick.
  const chimePinGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.10, 6);
  chimePinGeo.translate(0, -0.05, 0);
  const chimePinMat = mats.dark.clone();
  const chimeBodyGeo = new THREE.CylinderGeometry(0.085, 0.155, 1, 10);
  chimeBodyGeo.translate(0, -0.5, 0);
  const chimeGlassMat = mats.base.clone();
  chimeGlassMat.color.setHex(0xc4ecf2);
  chimeGlassMat.emissive.setHex(0x58c8e0).multiplyScalar(0.30);
  const chimeBeadGeo = new THREE.SphereGeometry(0.055, 8, 6);
  const chimeBeadMat = mats.base.clone();
  chimeBeadMat.color.setHex(0xe8f8fb);
  chimeBeadMat.emissive.setHex(0x58c8e0).multiplyScalar(0.48);
  const chimePins = new THREE.InstancedMesh(chimePinGeo, chimePinMat, 7);
  const chimeBodies = new THREE.InstancedMesh(chimeBodyGeo, chimeGlassMat, 7);
  const chimeBeads = new THREE.InstancedMesh(chimeBeadGeo, chimeBeadMat, 7);
  // Cover the full chime pendulum swing volume so frustum culling never clips animated parts.
  const chimeSwingSphere = new THREE.Sphere(new THREE.Vector3(0, -0.55, 0), 2.2);
  chimePins.boundingSphere = chimeSwingSphere.clone();
  chimeBodies.boundingSphere = chimeSwingSphere.clone();
  chimeBeads.boundingSphere = chimeSwingSphere.clone();
  // Batch all seven swinging chimes' layer-1 ink outlines into one dynamic
  // LineSegments so the moving chimes keep their crisp ink edges in 1 draw call.
  const chimeEdgeGeo = new THREE.EdgesGeometry(chimeBodyGeo, 24);
  const chimeEdgeSrc = new Float32Array(chimeEdgeGeo.attributes.position.array);
  chimeEdgeGeo.dispose();
  const chimeInkPositions = new Float32Array(chimeEdgeSrc.length * 7);
  const chimeInkGeo = new THREE.BufferGeometry();
  const chimeInkPosAttr = new THREE.BufferAttribute(chimeInkPositions, 3);
  chimeInkPosAttr.setUsage(THREE.DynamicDrawUsage);
  chimeInkGeo.setAttribute('position', chimeInkPosAttr);
  chimeInkGeo.boundingSphere = chimeSwingSphere.clone();
  const chimeInks = new THREE.LineSegments(chimeInkGeo, chimeInkMat);
  chimeInks.layers.set(1);
  crownGroup.add(chimePins, chimeBodies, chimeBeads, chimeInks);
  const chimePivots = [];
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2;
    const px = Math.cos(ang) * 1.02;
    const pz = Math.sin(ang) * 1.02;
    const pivot = new THREE.Group();
    pivot.position.set(px, -0.06, pz);
    crownGroup.add(pivot);
    const drop = 0.56 + (i % 3) * 0.16;
    chimePivots.push({ pivot, drop, glassMat: chimeGlassMat, beadMat: chimeBeadMat, phase: i * 1.31, freq: 2.2 + i * 0.34, speed: 0.85 + (i % 3) * 0.18 });
  }
  const chimeScratchMat = new THREE.Matrix4();
  const chimeOffsetMat = new THREE.Matrix4();
  const chimePosVec = new THREE.Vector3();
  const chimeScaleVec = new THREE.Vector3();
  const chimeIdentQuat = new THREE.Quaternion();
  const syncChimeInstances = () => {
    for (let i = 0; i < chimePivots.length; i++) {
      const cp = chimePivots[i];
      cp.pivot.updateMatrix();
      chimePins.setMatrixAt(i, cp.pivot.matrix);
      chimeOffsetMat.compose(chimePosVec.set(0, -0.10, 0), chimeIdentQuat, chimeScaleVec.set(1, cp.drop, 1));
      chimeScratchMat.multiplyMatrices(cp.pivot.matrix, chimeOffsetMat);
      chimeBodies.setMatrixAt(i, chimeScratchMat);
      const me = chimeScratchMat.elements;
      const base = i * chimeEdgeSrc.length;
      for (let k = 0; k < chimeEdgeSrc.length; k += 3) {
        const x = chimeEdgeSrc[k];
        const y = chimeEdgeSrc[k + 1];
        const z = chimeEdgeSrc[k + 2];
        chimeInkPositions[base + k] = me[0] * x + me[4] * y + me[8] * z + me[12];
        chimeInkPositions[base + k + 1] = me[1] * x + me[5] * y + me[9] * z + me[13];
        chimeInkPositions[base + k + 2] = me[2] * x + me[6] * y + me[10] * z + me[14];
      }
      chimeOffsetMat.makeTranslation(0, -0.10 - cp.drop, 0);
      chimeScratchMat.multiplyMatrices(cp.pivot.matrix, chimeOffsetMat);
      chimeBeads.setMatrixAt(i, chimeScratchMat);
    }
    chimePins.instanceMatrix.needsUpdate = true;
    chimeBodies.instanceMatrix.needsUpdate = true;
    chimeBeads.instanceMatrix.needsUpdate = true;
    chimeInkPosAttr.needsUpdate = true;
  };
  syncChimeInstances();
  chimeGroup.add(crownGroup);
  // A soft glacier halo riding the crown — the tree's own still light.
  const chimeTex = moteTexture();
  const { sprite: chimeHalo, mat: chimeHaloMat } = addHalo(chimeGroup, {
    map: chimeTex, color: 0xc4ecf2, opacity: 0.10, x: crownX, y: crownY + 0.55, size: 2.4,
  });
  // A faint glacier rim veil hugging the dais edge.
  const { mesh: chimeRim, mat: chimeRimMat } = addRimVeil(chimeGroup, {
    light: mats.light, color: 0x9fe0ec, opacity: 0.12, radius: 2.12, tube: 0.07, segments: 64, y: 0.05,
  });
  setLandmarkLayers(chimeGroup);
  landmarkParts.push([chimeGroup, [crownGroup]]);
  group.add(chimeGroup);
  const chimePulse = addRingPulse(group, CHIME_TREE.x, chimeY, CHIME_TREE.z, { color: 0x9fe0ec, inner: 1.9, outer: 2.5, segs: 56, lift: 0.24, dur: 2.7, grow: 5.0, opacity: 0.30 });
  // Keep the trunk and the crown clear of the player's approach — the chime
  // tree is a place to rest against, not a walkable corridor.
  blockers.push({ x: CHIME_TREE.x, z: CHIME_TREE.z, r: 1.8 });

  // The tree chimes on its own clock — derived, never stored — and the read
  // fires once: a ring plus a flare that settles on its own clock.
  let chimeFlare = 0;
  let chimeTime = 0;
  const updateChimeTree = (dt, shimmer = 0, swell = 0) => {
    chimePulse.update(dt);
    chimeTime += dt;
    chimeFlare = Math.max(0, chimeFlare - dt);
    const target = clamp(shimmer, 0, 1);
    const flareOn = chimeFlare > 0;
    // The chimes swing wider with the gale, the shimmer and the flare — a
    // fresh reset still reads as the rest state: the ring is dark, the halo
    // and veil are at their rest values and the chimes only swing in the
    // bare minimum.
    const amp = 0.05 + target * 0.12 + (flareOn ? 0.48 : 0) + swell * 0.12;
    for (const cp of chimePivots) {
      const sway = Math.sin(chimeTime * cp.freq + cp.phase) * amp * cp.speed;
      cp.pivot.rotation.z = sway;
      cp.pivot.rotation.x = Math.cos(chimeTime * cp.freq * 0.79 + cp.phase * 1.31) * amp * 0.42 * cp.speed;
    }
    syncChimeInstances();
    const haloScale = 2.4 + target * 0.42 + (flareOn ? 0.55 : 0);
    chimeHaloMat.opacity = 0.10 + target * 0.20 + (flareOn ? 0.34 : 0) + 0.035 * Math.sin(chimeTime * 4.1);
    chimeHalo.scale.set(haloScale, haloScale, 1);
    chimeRimMat.opacity = 0.12 + target * 0.30;
    chimeGlassMat.emissive.setHex(0x58c8e0).multiplyScalar(0.30 + target * 0.34 + (flareOn ? 0.55 : 0));
    chimeBeadMat.emissive.setHex(0x58c8e0).multiplyScalar(0.44 + target * 0.36 + (flareOn ? 0.45 : 0));
  };
  const pulseChimeTree = () => {
    chimePulse.pulse();
    chimeFlare = 1.0;
  };
  const resetChimeTree = () => {
    chimePulse.reset?.();
    chimeTime = 0;
    chimeFlare = 0;
    chimeRimMat.opacity = 0.12;
    chimeHaloMat.opacity = 0.10;
    chimeHalo.scale.set(2.4, 2.4, 1);
    for (const cp of chimePivots) {
      cp.pivot.rotation.set(0, 0, 0);
    }
    syncChimeInstances();
    chimeGlassMat.emissive.setHex(0x58c8e0).multiplyScalar(0.30);
    chimeBeadMat.emissive.setHex(0x58c8e0).multiplyScalar(0.44);
  };

  // --- Fossil Ribcage: a half-buried arch of ancient ribs on the far western rim
  // — the frontier's own deep time. A slim arched toon spine riding a low dais,
  // with seven pale bone ribs at its own stations rising off the dais and over
  // the spine — the cross-section of an old animal lying across the rim. A
  // derived, never-armed landmark: the ribs breathe with proximity, the read
  // fires once — a ring plus a flare that sweeps a warm light down the spine —
  // and the survey logs it once.
  const ribY = groundHeight(RIBCAGE.x, RIBCAGE.z);
  pb.cyl(3.30, 3.70, 0.26, 24, mats.dark, RIBCAGE.x, ribY + 0.09, RIBCAGE.z, { angle: 60 });
  const ribGroup = new THREE.Group();
  ribGroup.position.set(RIBCAGE.x, ribY + 0.20, RIBCAGE.z);
  // Lay the spine across the screen so the viewer reads it as an ancient
  // skeleton lying across the rim, not a one-dimensional arch.
  ribGroup.rotation.y = 0.55;
  const ribInkMat = new THREE.LineBasicMaterial({ color: 0x241a12 });
  // The spine — a slim arched beam riding the dais, the fossil's spine.
  const spineCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-2.7, 0.10, 0),
    new THREE.Vector3(-1.5, 0.55, 0),
    new THREE.Vector3(0, 0.78, 0),
    new THREE.Vector3(1.5, 0.55, 0),
    new THREE.Vector3(2.7, 0.10, 0),
  ]);
  const spineGeo = new THREE.TubeGeometry(spineCurve, 28, 0.13, 8);
  const spineMat = mats.base.clone();
  spineMat.color.setHex(0xd8c5a0);
  spineMat.emissive.setHex(0xf0ddb8).multiplyScalar(0.14);
  const spine = new THREE.Mesh(spineGeo, spineMat);
  queueInk(spine, spineGeo, 24, ribInkMat);
  ribGroup.add(spine);
  // Seven bone ribs at stations along the spine, each a full torus standing
  // perpendicular to the spine — the ring sinks into the dais on its two legs
  // and arches over the spine, so the ribs read as half-buried cross-sections
  // of an old animal. Each rib gets its own mat so the read can sweep the
  // light down the skeleton rib by rib.
  const ribXs = [-2.10, -1.40, -0.70, 0.00, 0.70, 1.40, 2.10];
  const ribRs = [0.85, 1.12, 1.36, 1.52, 1.36, 1.12, 0.85];
  const ribGeos = [];
  const ribRanges = [];
  let ribVertOffset = 0;
  const ribColor = new THREE.Color(0xd9c9a8);
  const ribs = [];
  for (let i = 0; i < 7; i++) {
    const exactGeo = new THREE.TorusGeometry(ribRs[i], 0.095, 6, 22);
    exactGeo.rotateY(Math.PI / 2);
    const rib = new THREE.Object3D();
    rib.position.set(ribXs[i], 0, 0);
    rib.updateMatrix();
    queueInk(rib, exactGeo, 24, ribInkMat);
    ribGroup.add(rib);

    const bakedGeo = exactGeo.clone();
    bakedGeo.translate(ribXs[i], 0, 0);
    const vCount = bakedGeo.attributes.position.count;
    const colors = new Float32Array(vCount * 3);
    for (let v = 0; v < vCount; v++) {
      colors[v * 3] = ribColor.r;
      colors[v * 3 + 1] = ribColor.g;
      colors[v * 3 + 2] = ribColor.b;
    }
    bakedGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    ribGeos.push(bakedGeo);
    ribRanges.push([ribVertOffset, ribVertOffset + vCount]);
    ribVertOffset += vCount;
    ribs.push({ mesh: rib, mat: null });
  }
  const ribMergedGeo = mergeGeometries(ribGeos);
  for (const g of ribGeos) g.dispose();
  const ribEmissiveArr = new Float32Array(ribVertOffset * 3);
  const ribEmissiveAttr = new THREE.BufferAttribute(ribEmissiveArr, 3);
  ribEmissiveAttr.setUsage(THREE.DynamicDrawUsage);
  ribMergedGeo.setAttribute('aEmissive', ribEmissiveAttr);
  ribMergedGeo.computeBoundingSphere();
  ribMergedGeo.computeBoundingBox();
  const ribMesh = new THREE.Mesh(ribMergedGeo, vertexEmissiveMat);
  ribGroup.add(ribMesh);
  for (let i = 0; i < 7; i++) {
    const [start, end] = ribRanges[i];
    const emissive = new THREE.Color();
    const ribMat = {
      isMaterial: true,
      emissive,
      setEmissive(hex, scalar = 1) {
        emissive.setHex(hex).multiplyScalar(scalar);
        for (let v = start; v < end; v++) {
          const j = v * 3;
          ribEmissiveArr[j] = emissive.r;
          ribEmissiveArr[j + 1] = emissive.g;
          ribEmissiveArr[j + 2] = emissive.b;
        }
      },
    };
    ribMat.setEmissive(0xf0ddb8, 0.20);
    ribs[i].mat = ribMat;
  }
  ribEmissiveAttr.needsUpdate = true;
  // A soft warm halo over the spine, the fossil's own still light.
  const ribHaloTex = moteTexture();
  const { sprite: ribHalo, mat: ribHaloMat } = addHalo(ribGroup, {
    map: ribHaloTex, color: 0xf0ddb8, opacity: 0.10, y: 1.45, size: 2.15,
  });
  // A faint warm rim veil hugging the dais edge.
  const { mesh: ribRim, mat: ribRimMat } = addRimVeil(ribGroup, {
    light: mats.light, color: 0xe8d5b0, opacity: 0.12, radius: 3.05, tube: 0.07, segments: 48, y: 0.05,
  });
  setLandmarkLayers(ribGroup);
  landmarkParts.push([ribGroup, [ribMesh]]);
  group.add(ribGroup);
  const ribPulse = addRingPulse(group, RIBCAGE.x, ribY, RIBCAGE.z, { color: 0xf0ddb8, inner: 2.2, outer: 2.8, segs: 56, lift: 0.24, dur: 2.4, grow: 5.0, opacity: 0.30 });
  // Keep the dais and the ribs clear of the player's approach — a place to
  // rest against, not a walkable corridor.
  blockers.push({ x: RIBCAGE.x, z: RIBCAGE.z, r: 2.9 });

  // The ribs breathe on their own clock — derived, never stored — and the
  // read fires once: a ring plus a flare that sweeps a warm light down the
  // spine, one rib at a time.
  let ribFlare = 0;
  let ribTime = 0;
  let ribSweep = 0;
  const updateRibcage = (dt, shimmer = 0) => {
    ribPulse.update(dt);
    ribTime += dt;
    ribFlare = Math.max(0, ribFlare - dt);
    ribSweep = ribFlare > 0 ? ribSweep + dt : 0;
    const target = clamp(shimmer, 0, 1);
    const flareOn = ribFlare > 0;
    for (let i = 0; i < ribs.length; i++) {
      const passed = ribSweep > i * 0.13;
      const lit = flareOn && passed;
      ribs[i].mat.setEmissive(0xf0ddb8, lit ? 0.72 : 0.20 + target * 0.26);
    }
    ribEmissiveAttr.needsUpdate = true;
    spineMat.emissive.setHex(0xf0ddb8).multiplyScalar(flareOn ? 0.42 : 0.14 + target * 0.15);
    const haloScale = 2.15 + target * 0.36 + (flareOn ? 0.45 : 0);
    ribHaloMat.opacity = 0.10 + target * 0.18 + (flareOn ? 0.28 : 0) + 0.03 * Math.sin(ribTime * 3.1);
    ribHalo.scale.set(haloScale, haloScale, 1);
    ribRimMat.opacity = 0.12 + target * 0.30;
  };
  const pulseRibcage = () => {
    ribPulse.pulse();
    ribFlare = 1.2;
    ribSweep = 0;
  };
  const resetRibcage = () => {
    ribPulse.reset?.();
    ribTime = 0;
    ribFlare = 0;
    ribSweep = 0;
    ribRimMat.opacity = 0.12;
    ribHaloMat.opacity = 0.10;
    ribHalo.scale.set(2.15, 2.15, 1);
    spineMat.emissive.setHex(0xf0ddb8).multiplyScalar(0.14);
    for (const r of ribs) r.mat.setEmissive(0xf0ddb8, 0.20);
    ribEmissiveAttr.needsUpdate = true;
  };

  // --- crystal fields and boulders
  const crystals = [], glass = crystalMaterial();
  for (let i = 0; i < 46; i++) {
    const a = r.range(0, Math.PI * 2), dist = r.range(70, 520);
    const x = Math.sin(a) * dist, z = Math.cos(a) * dist;
    if (x > -78 && x < 46 && z > -50 && z < 34) continue; // keep the apron clear
    if (Math.hypot(x - camp.x, z - camp.z) < 24) continue; // keep mining camp clear
    if (isNearLandmark(x, z, 'scatter')) continue; // keep every landmark clear
    const gy = groundHeight(x, z);
    const isCyan = !r.chance(0.7);
    const index = crystals.length, typeIndex = isCyan ? 1 + index % 4 : index % 5;
    // Keep the original six random samples per shard in the placement stream.
    // The next cluster's coordinates and its saved index must stay together.
    const samples = r.int(3, 6) * 6;
    for (let k = 0; k < samples; k++) r.next();
    const cluster = { track: [], index, x, y: gy, z, isCyan, typeIndex };
    const { geo, edges } = growCluster(cluster);
    pb.add(geo, glass, { edges, track: cluster.track });
    bedrock(pb, mats.rock, cluster);
    geo.computeBoundingBox();
    blockers.push({ x, z, r: 2.0, crystal: true, y1: geo.boundingBox.max.y });
    crystals.push(cluster);
  }
  const boulders = [];
  for (let i = 0; i < 36; i++) {
    const a = r.range(0, Math.PI * 2), dist = r.range(60, 560);
    const x = Math.sin(a) * dist, z = Math.cos(a) * dist;
    if (x > -78 && x < 46 && z > -50 && z < 34) continue;
    if (Math.hypot(x - camp.x, z - camp.z) < 24) continue;
    if (isNearLandmark(x, z, 'scatter')) continue; // keep every landmark clear
    const rad = r.range(1.2, 4.5);
    // IcosahedronGeometry is already non-indexed; guard like rock()/makeMesa do
    // so a three.js change to indexed primitives can't silently duplicate geometry.
    let bg = new THREE.IcosahedronGeometry(rad, 1);
    if (bg.index) bg = bg.toNonIndexed();
    const bp = bg.attributes.position;
    for (let k = 0; k < bp.count; k++) { const f = 1 + (noise2(bp.getX(k) + i, bp.getZ(k) * 1.3) - 0.5) * 0.6; bp.setXYZ(k, bp.getX(k) * f, bp.getY(k) * f * 0.7, bp.getZ(k) * f); }
    bg.computeVertexNormals();
    bg.translate(x, groundHeight(x, z) + rad * 0.4, z);
    const track = [];
    pb.add(bg, mats.rock, { angle: 60, track });
    blockers.push({ x, z, r: rad * 1.1 });
    boulders.push({ track, x, y: groundHeight(x, z), z, r: rad });
  }

  // --- Signal Ridge: a small beacon spire on the plains beside the road, a
  // landmark that gives the approach a point of interest. The red lamp shares
  // mats.redLamp, which pulses globally, so the beacon blinks on its own.
  const beacon = BEACON;
  const beaconY = groundHeight(beacon.x, beacon.z);
  pb.cyl(2.3, 3.0, 0.8, 14, mats.base, beacon.x, beaconY + 0.35, beacon.z, { angle: 60 });
  pb.cyl(0.85, 2.15, 7.6, 9, mats.rock, beacon.x, beaconY + 4.15, beacon.z, { angle: 40 });
  // Bolted rails follow the nine faces of the stone pylon, with a hooded
  // transponder on the side visible from the station.
  for (let i = 0; i < 9; i++) {
    const rotY = i * Math.PI * 2 / 9;
    pb.box(0.24, 6.68, 0.22, i % 3 ? mats.frame : mats.rust, beacon.x + Math.sin(rotY) * 1.47,
      beaconY + 4.36, beacon.z + Math.cos(rotY) * 1.47, { rotY, rotX: -0.17 });
  }
  for (const [yy, radius, trim] of [[1.07, 2.25, mats.frame], [2.61, 2.03, mats.rust],
    [6.57, 1.32, mats.rust], [7.68, 1.22, mats.frame]]) {
    pb.cyl(radius - 0.09, radius, 0.45, 9, trim, beacon.x, beaconY + yy, beacon.z);
  }
  pb.cyl(1.22, 1.22, 0.12, 9, mats.lightWarm, beacon.x, beaconY + 7.95, beacon.z, { ink: false });
  pb.cyl(1.39, 1.3, 0.29, 9, mats.dark, beacon.x, beaconY + 8.13, beacon.z);
  pb.box(0.95, 1.05, 0.49, mats.frame, beacon.x, beaconY + 1.93, beacon.z + 2);
  pb.box(0.73, 0.62, 0.06, mats.shipTeal, beacon.x, beaconY + 1.91, beacon.z + 2.26);
  for (let i = 0; i < 4; i++) {
    pb.box(0.08, 0.1 + i * 0.09, 0.04, mats.lightWarm,
      beacon.x - 0.22 + i * 0.15, beaconY + 1.79 + i * 0.045, beacon.z + 2.31, { ink: false });
  }
  pb.cyl(0.13, 0.24, 2.1, 8, mats.frame, beacon.x + 0.85, beaconY + 9.3, beacon.z - 0.24);
  pb.cyl(0.2, 0.24, 0.41, 8, mats.redLamp, beacon.x + 0.85, beaconY + 10.55, beacon.z - 0.24, { ink: false });
  // Revolve a full dish section so the concave reflector and rear shell
  // both catch the ink and light, even when viewed from the road below.
  const dish = new THREE.Matrix4().makeRotationX(1.08);
  dish.setPosition(beacon.x - 0.63, beaconY + 9.08, beacon.z - 0.14);
  pb.cyl(0.19, 0.42, 0.89, 8, mats.frame, beacon.x - 0.63, beaconY + 8.69, beacon.z - 0.14);
  const profile = [[0, -0.13], [0.52, -0.05], [0.97, 0.14], [1.35, 0.39],
    [1.35, 0.51], [0.97, 0.25], [0.52, 0.07], [0, 0]].map(([r, h]) => new THREE.Vector2(r, h));
  pb.add(new THREE.LatheGeometry(profile, 18).applyMatrix4(dish), mats.hull, { angle: 50 });
  pb.cyl(0.06, 0.16, 1.06, 8, mats.shipTeal, 0, 0.5, 0, { matrix: dish });
  pb.cyl(0.14, 0.17, 0.24, 8, mats.rust, 0, 1.1, 0, { matrix: dish });
  blockers.push({ x: beacon.x, z: beacon.z, r: 2.8 });

  // Activation feedback: an expanding shimmer ring at the spire's base, fired
  // when the beacon is re-armed from the walk (see the main.js interactable).
  const beaconPulse = addHeldBeamPulse(group, beacon.x, beaconY, beacon.z, {
    ring: { color: 0xffd9a0, inner: 2.6, outer: 3.2, segs: 44, lift: 0.14, dur: 2.4, grow: 5.5, opacity: 0.5 },
    beam: { color: 0xffd9a0, top: 0.42, bottom: 0.95, height: 46, radial: 10, lift: 24.5, fade: 1.4, base: 0.20, flicker: 0.07, flickerHz: 2.1, sway: 0.12, swayHz: 1.7 },
  });

  // --- plains sage: low toon shrubs scattered across the open ground
  // (non-collidable, so the walkways and the rover line stay untouched)
  for (let i = 0; i < 150; i++) {
    const a = r.range(0, Math.PI * 2), dist = r.range(55, 430);
    const x = Math.sin(a) * dist, z = Math.cos(a) * dist;
    if (x > -78 && x < 46 && z > -50 && z < 34) continue; // keep the apron clear
    if (Math.hypot(x - camp.x, z - camp.z) < 24) continue; // keep mining camp clear
    if (isNearLandmark(x, z, 'sage')) continue; // keep every landmark clear
    if (distToRoad(x, z) < 6.5) continue; // keep the road line clear
    let blocked = false;
    for (const b of blockers) { if (Math.hypot(x - b.x, z - b.z) < b.r + 1.2) { blocked = true; break; } }
    if (blocked) continue;
    const gy = groundHeight(x, z);
    const blades = r.int(3, 5);
    const bright = i % 4 === 0;
    const mat = bright ? mats.plantLight : mats.plant;
    for (let k = 0; k < blades; k++) {
      const lean = r.range(0.3, 0.62);
      const len = r.range(0.45, 0.95);
      const rad = r.range(0.12, 0.24);
      const yaw = r.range(0, Math.PI * 2);
      const tx = x + r.range(-0.5, 0.5), tz = z + r.range(-0.5, 0.5);
      const { geometry: gcone, edges } = cloneUnitCone(rad, len, 5, { angle: 10 });
      gcone.translate(0, len / 2, 0);
      gcone.rotateZ(lean);
      gcone.rotateY(yaw);
      gcone.translate(tx, gy - 0.04, tz);
      if (edges) {
        edges.translate(0, len / 2, 0);
        edges.rotateZ(lean);
        edges.rotateY(yaw);
        edges.translate(tx, gy - 0.04, tz);
      }
      pb.add(gcone, mat, { angle: 10, edges });
    }
  }

  // The baked meadow field. Grass keeps off the apron, the road, the camp and
  // every landmark's own footprint. Queued on the worker so it overlaps with
  // sky setup and mergeLandmarks below.
  fieldBaker.queueField({
    road,
    spots: [
      { x: camp.x, z: camp.z, r: 19, soft: 6 },
      { x: LAGOON.x, z: LAGOON.z, r: LAGOON.r + 0.5, soft: 2 },
      ...LANDMARK_EXCLUSIONS.filter((l) => l.name !== 'lagoon').map((l) => ({ x: l.x, z: l.z, r: l.r + 0.6 })),
      ...blockers.filter((b) => !b.mesa).map((b) => ({ x: b.x, z: b.z, r: b.r * 0.9, soft: 1.5 })),
    ],
  });

  // sky dome
  const ridgesBake = paintRidges({
    deferred: true,
    onReady: (texture) => {
      skyUniforms.uRidges.value = texture;
    },
  });
  const skyUniforms = {
    uTop: { value: new THREE.Color(0x312068) },
    uMiddle: { value: new THREE.Color(0xa0579d) },
    uRidges: { value: ridgesBake.texture },
    uDaylight: { value: 0.3 },
    uHorizon: { value: new THREE.Color(0xd3c2ec) },
    uGround: { value: new THREE.Color(0xe4d9ee) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSpace: { value: 0 },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(950, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        varying float vLongitude;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vLongitude = uv.x;
          gl_Position = projectionMatrix * viewMatrix * wp;
          gl_Position.z = gl_Position.w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop, uMiddle, uHorizon, uGround, uSunDir;
        uniform float uSpace, uDaylight;
        uniform sampler2D uRidges;
        varying vec3 vWorld;
        varying float vLongitude;
        void main() {
          vec3 d = normalize(vWorld - cameraPosition);
          float h = d.y;
          float s = max(dot(d, uSunDir), 0.);
          float corona = pow(s, 94.);
          float disc = smoothstep(.99950, .99961, s);
          vec3 sky = mix(uHorizon, uMiddle, smoothstep(0., .34, h));
          sky = mix(sky, uTop, smoothstep(.22, .81, h));
          sky = mix(sky, uGround, smoothstep(0., .15, -h));
          float sunset = 1. - smoothstep(.26, .68, uDaylight);
          sky += vec3(.48, .15, .06) * sunset * pow(s, 6.);
          sky += vec3(.93, .69, .40) * (corona * .37 + pow(s, 21.) * .15);
          vec3 orbit = mix(vec3(.035, .027, .082), vec3(.007, .006, .025), clamp(h + .2, 0., 1.));
          vec3 c = mix(sky, orbit + vec3(1., .9, .95) * pow(s, 400.) * .6, uSpace);
          // Resolve the sun in the sky pass so the peaks occlude it and
          // its disc stays circular even when the ship is far from home.
          c = mix(c, vec3(1., .71, .41), smoothstep(.9977, .9984, s) * .21);
          c = mix(c, vec3(1., .97, .85), disc);
          corona = max(corona, disc);
          // Paint a second, distant range behind the physical mesas. The
          // horizon sinks below the flight path as the shuttle gains altitude.
          if (cameraPosition.y < 270.) {
            float ridgeHeight = (h + cameraPosition.y / 1400.) * 5.;
            // Sample before masking. Implicit texture derivatives inside a
            // divergent branch can leave a dotted seam above the range.
            vec4 ridge = texture2D(uRidges, vec2(vLongitude, ridgeHeight));
            float alpha = ridge.a * smoothstep(-.06, .08, ridgeHeight) *
                          (1. - smoothstep(.86, 1., ridgeHeight)) *
                          (1. - smoothstep(130., 270., cameraPosition.y));
            vec3 rock = ridge.rgb * mix(vec3(.17, .17, .32), vec3(1.), smoothstep(0., .26, uDaylight));
            rock = mix(rock, uHorizon, .12 + .14 * corona + .24 * smoothstep(.33, .95, uDaylight));
            c = mix(c, rock, alpha);
            corona *= 1. - alpha;
          }
          // Alpha is the glow mask read by the bloom pass.
          gl_FragColor = vec4(c, corona * .68);
        }`,
    })
  );
  sky.layers.set(1);
  sky.frustumCulled = false;
  // Draw at the far plane after opaque geometry. Rooms, terrain and ships
  // reject occluded sky fragments before shading, even from inside the bay.
  sky.renderOrder = 100;
  const skyRig = new THREE.Group();
  skyRig.add(sky);
  scene.add(skyRig);

  // Keep the world-space anchor for the sun, whose disc now lives in the dome.
  const sunGroup = new THREE.Group();
  skyRig.add(sunGroup);

  // light rig stays in scene independently of terrain so orbit still receives sun and hemi
  const sun = new THREE.DirectionalLight(0xffeaf3, 2.1);
  sun.target.position.set(0, 0, 0);
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xcfc0ea, 0x8a7399, 1.35);
  scene.add(hemi);

  scene.add(group);

  const topNight = new THREE.Color(0x0c0828), topLow = new THREE.Color(0x29205e), topHigh = new THREE.Color(0x3359c5);
  const midNight = new THREE.Color(0x352262), midLow = new THREE.Color(0x8b539a), midHigh = new THREE.Color(0x87a9ea);
  const horNight = new THREE.Color(0x643e78), horLow = new THREE.Color(0xffa687), horHigh = new THREE.Color(0xd5c5f5);
  const gndNight = new THREE.Color(0x3a2a50), gndDay = new THREE.Color(0xe4d9ee);
  const sunNight = new THREE.Color(0xd2a8ff), sunDay = new THREE.Color(0xffeaf3);
  const dir = new THREE.Vector3();
  // Light arrives from the sun's bearing but never lower than this, so the last
  // of the dusk still rakes across the plains instead of coming from below.
  const lightDir = new THREE.Vector3();
  const MIN_LIGHT_ELEVATION = 0.24;
  // Underground neither the sun nor the sky reaches the player: see setShade().
  const open = { sun: 1, sky: 1 };
  let sunLight = 2.1, skyLight = 1.35;

  function setSun(t) {
    const elev = lerp(-0.02, 0.48, t);
    const az = lerp(-0.22, 0.34, t);
    dir.set(Math.sin(az) * Math.cos(elev), Math.sin(elev), -Math.cos(az) * Math.cos(elev)).normalize();
    sunGroup.position.copy(dir).multiplyScalar(900);
    sunGroup.lookAt(skyRig.position);
    const le = Math.max(elev, MIN_LIGHT_ELEVATION);
    lightDir.set(Math.sin(az) * Math.cos(le), Math.sin(le), -Math.cos(az) * Math.cos(le));
    sun.position.copy(sun.target.position).addScaledVector(lightDir, 420);
    skyUniforms.uSunDir.value.copy(dir);
    skyUniforms.uDaylight.value = t;
    if (t < 0.22) {
      const u = clamp(t / 0.22, 0, 1);
      skyUniforms.uTop.value.copy(topNight).lerp(topLow, u);
      skyUniforms.uMiddle.value.copy(midNight).lerp(midLow, u);
      skyUniforms.uHorizon.value.copy(horNight).lerp(horLow, u);
      skyUniforms.uGround.value.copy(gndNight).lerp(gndDay, u);
      sun.color.copy(sunNight).lerp(sunDay, u);
      sunLight = lerp(0.55, 1.6, u);
      skyLight = lerp(0.72, 1.35, u);
    } else {
      const u = clamp((t - 0.22) / 0.78, 0, 1);
      skyUniforms.uTop.value.copy(topLow).lerp(topHigh, u);
      skyUniforms.uMiddle.value.copy(midLow).lerp(midHigh, u);
      skyUniforms.uHorizon.value.copy(horLow).lerp(horHigh, u);
      skyUniforms.uGround.value.copy(gndDay);
      sun.color.copy(sunDay);
      sunLight = lerp(1.6, 2.4, u);
      skyLight = 1.35;
    }
    setShade(open.sun, open.sky);
    return skyUniforms.uHorizon.value;
  }

  // How much of the sunlight and of the sky's glow reaches the player, 0..1.
  function setShade(sunK, skyK) {
    open.sun = sunK;
    open.sky = skyK;
    sun.intensity = sunLight * sunK;
    hemi.intensity = skyLight * skyK;
  }

  const setSpace = (v) => { skyUniforms.uSpace.value = v; };
  const world = {
    group, ground, field: null, fieldUniforms: null, mesaTop: null, sky, skyRig, sunGroup, sun, sunDir: dir, lightDir, hemi, setSun, setShade, setSpace, setSurfaceFade, motes,
    horizonStages: [ridgesBake.bake],
    // `low` things can be flown over (see Controls.canStandAt)
    blockers: blockers.map((o) => ({ y0: -20, y1: 80, low: !o.mesa && !o.tall, ...o })),
    horizon: skyUniforms.uHorizon.value,
    crystals,
    boulders,
    road,
    camp: { x: camp.x, y: cy, z: camp.z },
    beacon: {
      x: beacon.x, y: beaconY, z: beacon.z,
      ring: beaconPulse.ring,
      beam: beaconPulse.beam,
      pulse: beaconPulse.pulse,
      hold: beaconPulse.hold,
      isHeld: beaconPulse.isHeld,
      reset: beaconPulse.reset,
      update: beaconPulse.update,
    },
    lens: {
      x: lens.x, y: lensY, z: lens.z,
      group: lensGroup,
      ring: lensPulse.ring,
      beam: lensPulse.beam,
      daisRing: lensDaisRing,
      pulse: lensPulse.pulse,
      hold: lensPulse.hold,
      isHeld: lensPulse.isHeld,
      reset: resetLens,
      update: updateLens,
    },
    windvane: {
      x: windvane.x, y: windvaneY, z: windvane.z,
      group: vaneHead,
      ring: windPulse.ring,
      pulse: pulseWindvane,
      reset: resetWindvane,
      update: updateWindvane,
      snapping() { return snapT > 0; },
    },
    dial: {
      x: DIAL.x, y: dialY, z: DIAL.z,
      radius: DIAL.r,
      group: dialGroup,
      gnomon: gnomonGroup,
      shadow: dialShadow,
      ring: dialPulse.ring,
      pulse: pulseDial,
      reset: resetDial,
      update: updateDial,
    },
    drift: {
      x: DRIFT.x, y: driftY, z: DRIFT.z,
      radius: DRIFT.r,
      group: driftGroup,
      ring: driftPulse.ring,
      pulse: pulseDrift,
      reset: resetDrift,
      update: updateDrift,
    },
    gate: {
      x: GATE.x, y: gateY, z: GATE.z,
      radius: GATE.r,
      group: gateGroup,
      ring: gatePulse.ring,
      pulse: pulseGate,
      reset: resetGate,
      update: updateGate,
    },
    shelter: {
      x: SHELTER.x, y: shelterY, z: SHELTER.z,
      radius: SHELTER.r,
      group: shelterGroup,
      ring: shelterPulse.ring,
      pulse: pulseShelter,
      reset: resetShelter,
      update: updateShelter,
    },
    well: {
      x: WELL.x, y: wellY, z: WELL.z,
      radius: WELL.r,
      group: wellGroup,
      beam: wellBeam,
      ring: wellPulse.ring,
      pulse: pulseWell,
      reset: resetWell,
      update: updateWell,
    },
    crag: {
      x: CRAG.x, y: cragY, z: CRAG.z,
      radius: CRAG.r,
      group: cragGroup,
      ring: cragPulse.ring,
      pulse: pulseCrag,
      reset: resetCrag,
      update: updateCrag,
    },
    cairn: {
      x: CAIRN.x, y: cairnY, z: CAIRN.z,
      radius: CAIRN.r,
      group: cairnGroup,
      ring: cairnPulse.ring,
      pulse: pulseCairn,
      reset: resetCairn,
      update: updateCairn,
    },
    horn: {
      x: HORN.x, y: hornY, z: HORN.z,
      radius: HORN.r,
      group: hornGroup,
      lip: hornLip,
      rimMat: hornRimMat,
      ring: hornPulse.ring,
      pulse: pulseHorn,
      reset: resetHorn,
      update: updateHorn,
    },
    harp: {
      x: HARP.x, y: harpY, z: HARP.z,
      radius: HARP.r,
      group: harpGroup,
      reeds: reeds,
      rimMat: harpRimMat,
      ring: harpPulse.ring,
      pulse: pulseHarp,
      reset: resetHarp,
      update: updateHarp,
    },
    bell: {
      x: BELL.x, y: bellY, z: BELL.z,
      radius: BELL.r,
      group: bellGroup,
      tap: bellTap,
      rimMat: bellRimMat,
      ring: bellPulse.ring,
      motes: bellBurst.motes,
      pulse: pulseBell,
      reset: resetBell,
      update: updateBell,
    },
    hearth: {
      x: HEARTH.x, y: hearthY, z: HEARTH.z,
      radius: HEARTH.r,
      group: hearthGroup,
      bowl: bowl,
      tongues: tongues,
      rimMat: hearthRimMat,
      ring: hearthPulse.ring,
      motes: hearthBurst.motes,
      pulse: pulseHearth,
      reset: resetHearth,
      update: updateHearth,
    },
    sunstalk: {
      x: SUNSTALK.x, y: sunstalkY, z: SUNSTALK.z,
      radius: SUNSTALK.r,
      group: sunstalkGroup,
      stalk: stalk,
      bloom: bloom,
      petals: petals,
      rimMat: sunstalkRimMat,
      ring: sunstalkPulse.ring,
      motes: sunstalkBurst.motes,
      pulse: pulseSunstalk,
      reset: resetSunstalk,
      update: updateSunstalk,
    },
    kite: {
      x: KITE.x, y: kiteY, z: KITE.z,
      radius: KITE.r,
      group: kiteGroup,
      mast: mast,
      canopy: canopy,
      canopyGroup: canopyGroup,
      tail: tailLinks,
      halo: kiteHalo,
      haloMat: kiteHaloMat,
      ring: kitePulse.ring,
      pulse: pulseKite,
      reset: resetKite,
      update: updateKite,
    },
    starwell: {
      x: STARWELL.x, y: starwellY, z: STARWELL.z,
      radius: STARWELL.r,
      group: starwellGroup,
      shaft: starwellShaft,
      sky: starwellSky,
      stars: starwellStars,
      rim: starwellRim,
      rimVeil: starwellRimVeil,
      rimVeilMat: starwellRimVeilMat,
      haloMat: starwellHaloMat,
      prisms: starwellPrisms,
      motes: starwellBurst.motes,
      ring: starwellPulse.ring,
      pulse: pulseStarwell,
      reset: resetStarwell,
      update: updateStarwell,
    },
    hourglass: {
      x: HOURGLASS.x, y: hourglassY, z: HOURGLASS.z,
      radius: HOURGLASS.r,
      group: hourGroup,
      lowerBulb: hourLowerBulb,
      upperBulb: hourUpperBulb,
      waist: hourWaist,
      collar: hourCollar,
      sandLower: hourSandLower,
      sandUpper: hourSandUpper,
      stream: hourStream,
      halo: hourHalo,
      haloMat: hourHaloMat,
      rimVeil: hourRim,
      rimVeilMat: hourRimMat,
      motes: hourBurst.motes,
      ring: hourPulse.ring,
      pulse: pulseHourglass,
      reset: resetHourglass,
      update: updateHourglass,
    },
    sagetree: {
      x: SAGE_TREE.x, y: sageY, z: SAGE_TREE.z,
      radius: SAGE_TREE.r,
      group: treeGroup,
      trunk: trunk,
      canopy: treeCanopy,
      blobs: canopyBlobs,
      halo: treeHalo,
      haloMat: treeHaloMat,
      rimVeil: treeRim,
      rimVeilMat: treeRimMat,
      motes: treeBurst.motes,
      ring: treePulse.ring,
      pulse: pulseSageTree,
      reset: resetSageTree,
      update: updateSageTree,
    },
    glowcap: {
      x: GLOWCAP.x, y: glowcapY, z: GLOWCAP.z,
      radius: GLOWCAP.r,
      group: glowGroup,
      stump: stump,
      caps: caps.map((c) => c.cap),
      capsMats: caps.map((c) => c.mat),
      halo: glowHalo,
      haloMat: glowHaloMat,
      rimVeil: glowRim,
      rimVeilMat: glowRimMat,
      motes: glowBurst.motes,
      ring: glowPulse.ring,
      pulse: pulseGlowcap,
      reset: resetGlowcap,
      update: updateGlowcap,
    },
    roost: {
      x: MOTH_ROOST.x, y: roostY, z: MOTH_ROOST.z,
      radius: MOTH_ROOST.r,
      group: roostGroup,
      post: roostPost,
      head: roostHead,
      moths: moths,
      halo: roostHalo,
      haloMat: roostHaloMat,
      rimVeil: roostRim,
      rimVeilMat: roostRimMat,
      ring: roostPulse.ring,
      pulse: pulseRoost,
      reset: resetRoost,
      update: updateRoost,
    },
    compass: {
      x: COMPASS.x, y: compassY, z: COMPASS.z,
      radius: COMPASS.r,
      group: compassGroup,
      post: compassPost,
      collar: compassCollar,
      head: compassHead,
      needle: needleGroup,
      halo: compassHalo,
      haloMat: compassHaloMat,
      rimVeil: compassRim,
      rimVeilMat: compassRimMat,
      ring: compassPulse.ring,
      pulse: pulseCompass,
      reset: resetCompass,
      update: updateCompass,
    },
    orrery: {
      x: ORRERY.x, y: orreryY, z: ORRERY.z,
      radius: ORRERY.r,
      group: orreryGroup,
      post: orreryPost,
      collar: orreryCollar,
      head: orreryHead,
      sun: orrerySun,
      arms: arms,
      halo: orreryHalo,
      haloMat: orreryHaloMat,
      rimVeil: orreryRim,
      rimVeilMat: orreryRimMat,
      ring: orreryPulse.ring,
      pulse: pulseOrrery,
      reset: resetOrrery,
      update: updateOrrery,
    },
    lanternpost: {
      x: LANTERN_POST.x, y: lanternY, z: LANTERN_POST.z,
      radius: LANTERN_POST.r,
      group: lampGroup,
      post: lampPost,
      collar: lampCollar,
      base: lampBase,
      cage: lampCage,
      cap: lampCap,
      finial: lampFinial,
      halo: lampHalo,
      haloMat: lampHaloMat,
      rimVeil: lampRim,
      rimVeilMat: lampRimMat,
      ring: lampPulse.ring,
      pulse: pulseLamp,
      reset: resetLamp,
      update: updateLamp,
    },
    chimetree: {
      x: CHIME_TREE.x, y: chimeY, z: CHIME_TREE.z,
      radius: CHIME_TREE.r,
      group: chimeGroup,
      trunk: chimeTrunk,
      collar: chimeCollar,
      crown: crownGroup,
      chimes: chimePivots,
      halo: chimeHalo,
      haloMat: chimeHaloMat,
      rimVeil: chimeRim,
      rimVeilMat: chimeRimMat,
      ring: chimePulse.ring,
      pulse: pulseChimeTree,
      reset: resetChimeTree,
      update: updateChimeTree,
    },
    ribcage: {
      x: RIBCAGE.x, y: ribY, z: RIBCAGE.z,
      radius: RIBCAGE.r,
      group: ribGroup,
      spine: spine,
      spineMat,
      ribs: ribs.map((r) => ({ mesh: r.mesh, mat: r.mat })),
      halo: ribHalo,
      haloMat: ribHaloMat,
      rimVeil: ribRim,
      rimVeilMat: ribRimMat,
      ring: ribPulse.ring,
      pulse: pulseRibcage,
      reset: resetRibcage,
      update: updateRibcage,
    },
    lagoon: {
      x: LAGOON.x, y: lagoonY, z: LAGOON.z,
      radius: LAGOON.r,
      group: lagoonWater,
      water: lagoonWater,
      uniforms: lagoonUniforms,
      dais: { x: DAIS.x, y: daisY, z: DAIS.z, r: 1.3 },
      cup: { x: cupX, y: daisY + 1.95, z: cupZ },
      daisGroup,
      trough: trough,
      post: daisPost,
      rimVeilMat: daisRimMat,
      ring: lagoonPulse.ring,
      pulse: pulseLagoon,
      reset: resetLagoon,
      update: updateLagoon,
    },
    hollow: {
      x: HOLLOW.x, y: hollowY, z: HOLLOW.z,
      radius: HOLLOW.r,
      group: hollowShaft,
      ring: hollowPulse.ring,
      beam: hollowPulse.beam,
      collar: hollowDais,
      pulse: pulseHollow,
      hold: hollowPulse.hold,
      isHeld: hollowPulse.isHeld,
      reset: resetHollow,
      update: updateHollow,
    },
    spire: {
      x: spire.x, y: spireY, z: spire.z,
      group: spireGroup,
      pulseRings: choirPulse.rings.map((r) => r.mesh),
      beam: choirPulse.beam,
      pulse: choirPulse.pulse,
      hold: choirPulse.hold,
      isHeld: choirPulse.isHeld,
      reset: choirPulse.reset,
      update: updateSpire,
    },
    cavity: {
      x: cavity.x, y: cavityY, z: cavity.z,
      group: cavityGroup,
      ring: cavityRing,
      crystalMat: cavityCrystal,
      beam: cavityBeam,
      pool: pool,
      pulse: pulseCavity,
      reset: resetCavity,
      update: updateCavity,
      get resonance() { return cavityRes; },
      isResonating() { return cavityRes > 0.06; },
    },
    dishPivot,
  };
  // Every surface landmark as a uniform descriptor (src/landmarks.js) paired
  // with its handle, so main.js wires reset, interaction, shimmer and hum from
  // one list. The named handles above stay for the speedrun and debug tools.
  world.landmarks = LANDMARKS.map((def) => {
    if (!world[def.key]) throw new Error(`landmark ${def.key} has no outside.${def.key} handle`);
    return { ...def, obj: world[def.key] };
  });
  haloBatch.finalize();
  world.landmarkUpdater = createLandmarkUpdater(world.landmarks);
  for (const lm of world.landmarks) {
    const rawPulse = lm.obj.pulse;
    if (typeof rawPulse === 'function') {
      lm.obj.pulse = (...args) => {
        world.landmarkUpdater.wake(lm.key);
        return rawPulse(...args);
      };
    }
    const rawHold = lm.obj.hold;
    if (typeof rawHold === 'function') {
      lm.obj.hold = (on, ...args) => {
        if (on) world.landmarkUpdater.wake(lm.key);
        return rawHold(on, ...args);
      };
    }
  }
  const animatedMaterials = new Set([
    groundMat,
    tipMat,
    cavityBeam.material,
    pool.material,
    cavityRing.material,
    dialShadow.material,
    driftHearth.material,
    driftCollarMat,
    driftRimMat,
    gateLintel.material,
    gateKeystone.material,
    gateCollarMat,
    gateRimMat,
    shelterRimMat,
    billboardMat,
    instEmissiveMat,
    instEmissiveDoubleMat,
    vertexEmissiveMat,
    armRodMat,
    chimeGlassMat,
    chimeBeadMat,
  ]);
  for (const l of world.landmarks) {
    const obj = l.obj;
    if (obj.ring?.material) animatedMaterials.add(obj.ring.material);
    if (obj.beam?.material) animatedMaterials.add(obj.beam.material);
    if (Array.isArray(obj.pulseRings)) {
      for (const pr of obj.pulseRings) if (pr?.material) animatedMaterials.add(pr.material);
    }
  }
  mergeLandmarks(landmarkParts, world, {
    group,
    mats,
    animatedMaterials,
    movingRoots: new Set([vaneHead, mesasGroup]),
    pendingInk,
    vertexEmissiveMat,
  });
  const { field, mesaTop } = await fieldBaker.finish();
  // Drift from cool flats into broad fans of ochre. Keep the fine print
  // in UV space and vary the wash at the coarser terrain resolution.
  const washes = new THREE.Uint8BufferAttribute(positions.length, 3, true);
  const warmSand = new THREE.Color(0xffc997), coolSand = new THREE.Color(0xd6cffb);
  const wash = new THREE.Color();
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], z = positions[i + 2];
    const warm = smoothstep(0.24, 0.76, noise2(x * 0.045 - z * 0.025, z * 0.02));
    wash.copy(coolSand).lerp(warmSand, warm * (1 - field.density(x, z)));
    washes.setXYZ(i / 3, wash.r, wash.g, wash.b);
  }
  gg.setAttribute('color', washes);
  const fieldUniforms = createFieldUniforms(field);
  tintGround(groundMat, fieldUniforms);
  world.field = field;
  world.fieldUniforms = fieldUniforms;
  world.mesaTop = mesaTop;
  if (pendingInk.length) {
    const bins = new Map();
    let binQueue = null;
    let binIdx = 0;
    world.inkReady = scheduleInkEdges(pendingInk, {
      budgetMs: 4,
      onEdge: (edges, task) => {
        if (task.mergeRoot) {
          let matBins = bins.get(task.mergeRoot);
          if (!matBins) { matBins = new Map(); bins.set(task.mergeRoot, matBins); }
          const key = `${task.mergeBinKey ?? ''}|${task.inkMaterial.uuid}`;
          let bin = matBins.get(key);
          if (!bin) { bin = { material: task.inkMaterial, list: [] }; matBins.set(key, bin); }
          bin.list.push(edges);
        } else {
          const lines = new THREE.LineSegments(edges, task.inkMaterial);
          lines.layers.set(task.layer);
          task.target.add(lines);
        }
      },
      finalize: () => {
        if (!binQueue) {
          binQueue = [];
          for (const [root, matBins] of bins) {
            for (const bin of matBins.values()) {
              binQueue.push({ root, material: bin.material, list: bin.list });
            }
          }
          bins.clear();
          if (!binQueue.length) return false;
        }
        const bin = binQueue[binIdx++];
        const merged = mergeGeometries(bin.list);
        for (const g of bin.list) g.dispose();
        bin.list.length = 0;
        if (merged) {
          merged.computeBoundingSphere();
          const lines = new THREE.LineSegments(merged, bin.material);
          lines.layers.set(1);
          bin.root.add(lines);
        }
        return binIdx < binQueue.length;
      },
    }).catch((err) => {
      console.warn('Optional landmark ink unavailable; keeping solid landmarks:', err);
    }).finally(() => {
      for (const matBins of bins.values()) {
        for (const { list } of matBins.values()) {
          for (const g of list) g.dispose();
        }
      }
      bins.clear();
      if (binQueue) {
        for (let i = binIdx; i < binQueue.length; i++) {
          for (const g of binQueue[i].list) g.dispose();
          binQueue[i].list.length = 0;
        }
      }
    });
  } else {
    world.inkReady = Promise.resolve();
  }
  return world;
  } finally {
    fieldBaker.dispose();
  }
}
