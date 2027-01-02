// No Man's Sky style Deployable Frontier Base Tech & Modular Architecture:
//   Tech: beacon, pylon, miner, jumppad, reactor, pad
//   Structures: foundation, wall, ramp, roof, hab
//   Defense: turret (autonomous tracking pulse cannon)
// Pure Three.js + optional localStorage persistence with zero runtime deps.
import * as THREE from 'three';
import { mergeGeometries } from './builder.js';
import { storage } from './storage.js';
import { TECH_RECIPES } from './worldData.js';

export { TECH_RECIPES };

const STORAGE_KEY = 'solistation-base-v1';
const MAX_ITEMS = 48;
export const POWER_RANGE = 28;
const TURRET_RANGE = 40;
export const POWERED_KINDS = new Set(['turret', 'miner', 'pylon', 'hab', 'silo', 'teleporter', 'geobay', 'scanner']);
export const SILO_CAP = Object.freeze({ quartz: 60, sungold: 30 });

// Auto-Harvester hotspot density multiplier (1.0× baseline -> up to 2.5× near
// active mineral lodes & Prism Thermal Geysers). Pure helper shared by BaseBuilder and BuildMode.
export function hotspotMultiplier(pos, { deposits = null, geysers = null } = {}) {
  if (!pos) return 1;
  let bonus = 0;
  const list = deposits?.list ?? (Array.isArray(deposits) ? deposits : null);
  if (list) {
    for (const d of list) {
      if ((d.left ?? 1) <= 0) continue;
      const dist = Math.hypot(d.x - pos.x, d.z - pos.z);
      if (dist <= 22) {
        const w = 1 - dist / 22;
        bonus += (d.item === 'sungold' ? 0.55 : 0.35) * w;
      }
    }
  }
  const vents = geysers?.geysers ?? (Array.isArray(geysers) ? geysers : null);
  if (vents) {
    for (const g of vents) {
      const dist = Math.hypot(g.x - pos.x, g.z - pos.z);
      if (dist <= 26) bonus += 0.85 * (1 - dist / 26);
    }
  }
  return Math.min(2.5, Math.round((1 + bonus) * 100) / 100);
}

const _tplMat = new THREE.Matrix4();
const _tplSubMat = new THREE.Matrix4();
const _tplPos = new THREE.Vector3();
const _tplScale = new THREE.Vector3(1, 1, 1);
const _tplQuat = new THREE.Quaternion();
const _tplEuler = new THREE.Euler(0, 0, 0, 'XYZ');

const _templateCache = new Map();
const _pooledMaterials = new Map();
const _templateOwners = new Set();

export function registerTechTemplateOwner(owner) {
  if (owner) _templateOwners.add(owner);
}

export function releaseTechTemplateOwner(owner) {
  if (owner) _templateOwners.delete(owner);
  if (_templateOwners.size === 0) _disposeTemplateCache();
}

function _disposeTemplateCache() {
  for (const tpl of _templateCache.values()) {
    for (const part of tpl.staticParts) part.geometry.dispose();
    for (const part of tpl.animParts) part.geometry.dispose();
  }
  _templateCache.clear();
  for (const mat of _pooledMaterials.values()) mat.dispose();
  _pooledMaterials.clear();
}

function _composePartMatrix(pos, rot, scale, out = _tplMat) {
  _tplPos.set(pos[0], pos[1], pos[2]);
  _tplEuler.set(rot[0], rot[1], rot[2], 'XYZ');
  _tplQuat.setFromEuler(_tplEuler);
  _tplScale.set(scale[0], scale[1], scale[2]);
  return out.compose(_tplPos, _tplQuat, _tplScale);
}

function _mergeNormalizedGeometries(geometries) {
  if (geometries.length === 1) {
    geometries[0].computeBoundingSphere();
    return geometries[0];
  }
  const anyNonIndexed = geometries.some((g) => g.index === null);
  const normalized = geometries.map((g) => {
    if (anyNonIndexed && g.index !== null) {
      const ni = g.toNonIndexed();
      g.dispose();
      return ni;
    }
    return g;
  });

  // Intersect attribute names across all geometries in the bucket.
  let common = Object.keys(normalized[0].attributes);
  for (let i = 1; i < normalized.length; i++) {
    const attrs = normalized[i].attributes;
    common = common.filter((name) => Boolean(attrs[name]));
  }
  for (const g of normalized) {
    for (const name of Object.keys(g.attributes)) {
      if (!common.includes(name)) g.deleteAttribute(name);
    }
  }

  const merged = mergeGeometries(normalized);
  for (const g of normalized) g.dispose();
  merged.computeBoundingSphere();
  return merged;
}

function _collectStatic(buckets, layer, matKey, ghostWire, geometry, pos = null, rot = null, scale = null, parentMat = null) {
  if (pos || rot || scale || parentMat) {
    const m = _composePartMatrix(pos || [0, 0, 0], rot || [0, 0, 0], scale || [1, 1, 1], _tplSubMat);
    if (parentMat) {
      _tplMat.multiplyMatrices(parentMat, m);
      geometry.applyMatrix4(_tplMat);
    } else {
      geometry.applyMatrix4(m);
    }
  }
  const key = `${layer}:${matKey}`;
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { layer, matKey, ghostWire, geometries: [] };
    buckets.set(key, bucket);
  }
  bucket.geometries.push(geometry);
}

function _buildTechTemplate(kind) {
  const staticBuckets = new Map();
  const animParts = [];
  const k = TECH_RECIPES[kind] ? kind : 'jumppad';

  if (k === 'beacon') {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      _collectStatic(
        staticBuckets, 0, 'dark', false,
        new THREE.BoxGeometry(0.14, 1.35, 0.16),
        [Math.cos(a) * 0.42, 0.56, Math.sin(a) * 0.42],
        [Math.sin(a) * 0.34, -a, -Math.cos(a) * 0.34],
      );
    }
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(0.09, 0.14, 1.45, 8), [0, 1.9, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(0.28, 0.34, 0.36, 8), [0, 1.15, 0]);
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.OctahedronGeometry(0.32, 0), [0, 2.75, 0]);
    _collectStatic(staticBuckets, 1, 'aura', false, new THREE.CylinderGeometry(0.14, 0.55, 65, 8, 1, true), [0, 33, 0]);
    const dishGeo = new THREE.ConeGeometry(0.45, 0.22, 10, 1, true);
    dishGeo.computeBoundingSphere();
    animParts.push({
      layer: 0, matKey: 'hull', ghostWire: true, geometry: dishGeo,
      pos: [0, 2.2, 0], rot: [0, 0, 0.52], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'pylon') {
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(0.62, 0.98, 0.38, 8), [0, 0.19, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(0.24, 0.34, 2.1, 8), [0, 1.3, 0]);
    const wingMat = new THREE.Matrix4();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      _composePartMatrix(
        [Math.cos(a) * 0.65, 1.35, Math.sin(a) * 0.65],
        [0, -a + Math.PI / 2, -0.32],
        [1, 1, 1],
        wingMat,
      );
      _collectStatic(staticBuckets, 0, 'dark', false, new THREE.BoxGeometry(0.12, 1.45, 0.72), null, null, null, wingMat);
      _collectStatic(staticBuckets, 1, 'glow', false, new THREE.BoxGeometry(0.04, 1.2, 0.56), [0.06, 0, 0], null, null, wingMat);
    }
    _collectStatic(staticBuckets, 1, 'pylonDome', true, new THREE.IcosahedronGeometry(2.6, 1), [0, 1.25, 0]);
    const ringGeo = new THREE.TorusGeometry(0.75, 0.075, 6, 20);
    ringGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: ringGeo,
      pos: [0, 2.45, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'miner') {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      _collectStatic(
        staticBuckets, 0, 'dark', false,
        new THREE.BoxGeometry(0.18, 2.25, 0.22),
        [Math.cos(a) * 0.85, 0.96, Math.sin(a) * 0.85],
        [Math.sin(a) * 0.36, -a, -Math.cos(a) * 0.36],
      );
    }
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(0.68, 0.56, 0.72, 8), [0, 2.05, 0]);
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.OctahedronGeometry(0.42, 0), [0, 2.68, 0]);
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.TorusGeometry(0.72, 0.07, 6, 20), [0, 0.14, 0], [Math.PI / 2, 0, 0]);
    const drillGeo = new THREE.ConeGeometry(0.36, 1.65, 6);
    drillGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: drillGeo,
      pos: [0, 0.92, 0], rot: [Math.PI, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'foundation') {
    for (const sx of [-1.7, 1.7]) {
      for (const sz of [-1.7, 1.7]) {
        _collectStatic(staticBuckets, 0, 'dark', false, new THREE.BoxGeometry(0.36, 2.8, 0.36), [sx, 0.0, sz]);
      }
    }
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(4.0, 0.36, 4.0), [0, 1.42, 0]);
    _collectStatic(staticBuckets, 1, 'glow', false, new THREE.BoxGeometry(4.08, 0.08, 4.08), [0, 1.56, 0]);
  } else if (k === 'wall') {
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.BoxGeometry(4.0, 3.2, 0.32), [0, 1.6, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(3.84, 1.05, 0.38), [0, 0.56, 0]);
    _collectStatic(staticBuckets, 0, 'rust', false, new THREE.BoxGeometry(4.08, 0.28, 0.42), [0, 3.12, 0]);
    _collectStatic(staticBuckets, 1, 'canopy', false, new THREE.BoxGeometry(3.2, 1.45, 0.08), [0, 1.92, 0]);
    _collectStatic(staticBuckets, 1, 'glow', false, new THREE.BoxGeometry(3.6, 0.07, 0.4), [0, 1.12, 0]);
  } else if (k === 'ramp') {
    const shape = new THREE.Shape();
    shape.moveTo(-2, 0);
    shape.lineTo(2, 0);
    shape.lineTo(2, 1.6);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 4.0, bevelEnabled: false });
    geo.rotateY(Math.PI / 2);
    geo.translate(-2.0, 0, 2.0);
    _collectStatic(staticBuckets, 0, 'hull', true, geo);
    for (let i = 0; i < 4; i++) {
      const u = (i + 0.5) / 4;
      _collectStatic(staticBuckets, 1, 'glow', false, new THREE.BoxGeometry(3.5, 0.06, 0.14), [0, u * 1.6 + 0.04, 2.0 - u * 4.0]);
    }
  } else if (k === 'roof') {
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.BoxGeometry(4.2, 0.24, 4.2), [0, 3.12, 0]);
    for (const z of [-1.2, -0.4, 0.4, 1.2]) {
      _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(3.6, 0.08, 0.42), [0, 3.28, z], [0.22, 0, 0]);
    }
    _collectStatic(staticBuckets, 1, 'glow', false, new THREE.BoxGeometry(3.4, 0.06, 3.4), [0, 3.02, 0]);
  } else if (k === 'hab') {
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(4.8, 5.2, 0.34, 12), [0, 0.17, 0]);
    _collectStatic(staticBuckets, 1, 'habDome', true, new THREE.SphereGeometry(4.7, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52), [0, 0.25, 0]);
    _collectStatic(staticBuckets, 1, 'habWire', true, new THREE.SphereGeometry(4.75, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52), [0, 0.25, 0]);
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.TorusGeometry(4.5, 0.08, 6, 28), [0, 0.36, 0], [Math.PI / 2, 0, 0]);
    const lanternGeo = new THREE.OctahedronGeometry(0.45, 0);
    lanternGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'habLantern', ghostWire: true, geometry: lanternGeo,
      pos: [0, 3.85, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'turret') {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      _collectStatic(
        staticBuckets, 0, 'dark', false,
        new THREE.BoxGeometry(0.2, 1.35, 0.22),
        [Math.cos(a) * 0.58, 0.58, Math.sin(a) * 0.58],
        [Math.sin(a) * 0.34, -a, -Math.cos(a) * 0.34],
      );
    }
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(0.44, 0.56, 0.34, 8), [0, 1.24, 0]);
    const housingGeo = new THREE.BoxGeometry(0.68, 0.42, 0.88);
    housingGeo.computeBoundingSphere();
    const barrels = [];
    for (const sx of [-0.22, 0.22]) {
      const brl = new THREE.CylinderGeometry(0.06, 0.08, 1.05, 8);
      brl.rotateX(Math.PI / 2);
      brl.translate(sx, 0, 0.65);
      barrels.push(brl);
    }
    const barrelsGeo = _mergeNormalizedGeometries(barrels);
    const opticGeo = new THREE.SphereGeometry(0.14, 8, 6);
    opticGeo.translate(0, 0.12, 0.46);
    opticGeo.computeBoundingSphere();
    animParts.push(
      { layer: 0, matKey: 'rust', ghostWire: false, geometry: housingGeo, pos: [0, 1.56, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'turretYaw' },
      { layer: 0, matKey: 'dark', ghostWire: false, geometry: barrelsGeo, pos: [0, 1.56, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'turretYaw' },
      { layer: 1, matKey: 'glow', ghostWire: true, geometry: opticGeo, pos: [0, 1.56, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'turretYaw' },
    );
  } else if (k === 'reactor') {
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(0.85, 1.15, 0.48, 6), [0, 0.24, 0]);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      _collectStatic(
        staticBuckets, 0, 'hull', false,
        new THREE.BoxGeometry(0.22, 3.6, 0.65),
        [Math.cos(a) * 0.72, 2.0, Math.sin(a) * 0.72],
        [0, -a + Math.PI / 2, 0.14],
      );
    }
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.TorusGeometry(1.15, 0.06, 6, 24), [0, 2.65, 0], [Math.PI / 2, 0, 0]);
    const crystalGeo = new THREE.OctahedronGeometry(0.72, 0);
    crystalGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: crystalGeo,
      pos: [0, 2.65, 0], rot: [0, 0, 0], scale: [0.85, 1.45, 0.85], anim: 'spin',
    });
  } else if (k === 'pad') {
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(2.6, 2.9, 0.34, 8), [0, 0.17, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(2.1, 2.2, 0.08, 8), [0, 0.36, 0]);
    const ringGeo = new THREE.TorusGeometry(2.35, 0.085, 6, 24);
    ringGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: ringGeo,
      pos: [0, 0.44, 0], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'door') {
    // Auto-sliding armored doorway bulkhead: static jambs + lintel + 2 sliding leaves
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.BoxGeometry(1.08, 3.2, 0.34), [-1.46, 1.6, 0]);
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.BoxGeometry(1.08, 3.2, 0.34), [1.46, 1.6, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(4.0, 0.65, 0.38), [0, 2.88, 0]);
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.BoxGeometry(2.1, 0.08, 0.42), [0, 2.52, 0]);
    const leftGeo = new THREE.BoxGeometry(0.92, 2.48, 0.18);
    leftGeo.computeBoundingSphere();
    const rightGeo = new THREE.BoxGeometry(0.92, 2.48, 0.18);
    rightGeo.computeBoundingSphere();
    animParts.push(
      { layer: 0, matKey: 'hull', ghostWire: true, geometry: leftGeo, pos: [-0.46, 1.24, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'doorLeft' },
      { layer: 0, matKey: 'hull', ghostWire: true, geometry: rightGeo, pos: [0.46, 1.24, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'doorRight' },
    );
  } else if (k === 'relay') {
    // Multi-hop Power Relay Mast
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(0.55, 0.85, 0.45, 6), [0, 0.22, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(0.14, 0.26, 3.3, 8), [0, 1.95, 0]);
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.OctahedronGeometry(0.32, 0), [0, 3.8, 0]);
    const coilGeo = new THREE.TorusGeometry(0.68, 0.075, 6, 20);
    coilGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: coilGeo,
      pos: [0, 3.25, 0], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'silo') {
    // Automated Resource Storage Silo with rising fill column
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(1.15, 1.32, 0.4, 8), [0, 0.2, 0]);
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(1.08, 1.15, 0.34, 8), [0, 3.15, 0]);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(0.16, 2.75, 0.16), [Math.cos(a) * 1.02, 1.72, Math.sin(a) * 1.02]);
    }
    _collectStatic(staticBuckets, 0, 'canopy', true, new THREE.CylinderGeometry(0.92, 0.92, 2.6, 12, 1, true), [0, 1.7, 0]);
    const fillGeo = new THREE.CylinderGeometry(0.74, 0.74, 2.4, 10);
    fillGeo.translate(0, 1.2, 0);
    fillGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: false, geometry: fillGeo,
      pos: [0, 0.42, 0], rot: [0, 0, 0], scale: [1, 0.1, 1], anim: 'siloFill',
    });
  } else if (k === 'teleporter') {
    // Harmonic Warp Gate stargate dais + twin pylons + spinning portal torus
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(2.15, 2.45, 0.32, 8), [0, 0.16, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(0.42, 3.4, 0.56), [-1.65, 1.85, 0], [0, 0, -0.08]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(0.42, 3.4, 0.56), [1.65, 1.85, 0], [0, 0, 0.08]);
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.BoxGeometry(3.2, 0.34, 0.58), [0, 3.62, 0]);
    _collectStatic(staticBuckets, 1, 'aura', false, new THREE.CircleGeometry(1.38, 24), [0, 2.0, 0]);
    const portalGeo = new THREE.TorusGeometry(1.48, 0.11, 8, 28);
    portalGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: portalGeo,
      pos: [0, 2.0, 0], rot: [0, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'geobay') {
    // No Man's Sky-inspired Exocraft Geobay summoning platform & holo arch
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(3.1, 3.5, 0.32, 8), [0, 0.16, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(2.55, 2.75, 0.12, 8), [0, 0.36, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(0.45, 2.4, 0.45), [-2.55, 1.35, 0], [0, 0, -0.22]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.BoxGeometry(0.45, 2.4, 0.45), [2.55, 1.35, 0], [0, 0, 0.22]);
    const haloGeo = new THREE.TorusGeometry(2.65, 0.09, 6, 28);
    haloGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: haloGeo,
      pos: [0, 0.56, 0], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else if (k === 'scanner') {
    // Planetary Signal Array dish pedestal + rotating harmonic radar dish
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(0.9, 1.25, 0.42, 8), [0, 0.21, 0]);
    _collectStatic(staticBuckets, 0, 'hull', false, new THREE.CylinderGeometry(0.26, 0.42, 2.6, 8), [0, 1.65, 0]);
    _collectStatic(staticBuckets, 1, 'glow', true, new THREE.OctahedronGeometry(0.32, 0), [0, 3.35, 0]);
    const dishGeo = new THREE.TorusGeometry(1.15, 0.085, 6, 24);
    dishGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'glow', ghostWire: true, geometry: dishGeo,
      pos: [0, 3.1, 0], rot: [0.65, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  } else {
    // Portable Jump-Pad
    _collectStatic(staticBuckets, 0, 'dark', false, new THREE.CylinderGeometry(1.65, 1.9, 0.26, 12), [0, 0.13, 0]);
    _collectStatic(staticBuckets, 1, 'glow', false, new THREE.CylinderGeometry(1.25, 1.35, 0.08, 12), [0, 0.28, 0]);
    const ringGeo = new THREE.TorusGeometry(1.45, 0.08, 6, 22);
    ringGeo.computeBoundingSphere();
    animParts.push({
      layer: 1, matKey: 'aura', ghostWire: true, geometry: ringGeo,
      pos: [0, 0.7, 0], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 1], anim: 'spin',
    });
  }

  const staticParts = [];
  for (const bucket of staticBuckets.values()) {
    staticParts.push({
      layer: bucket.layer,
      matKey: bucket.matKey,
      ghostWire: bucket.ghostWire,
      geometry: _mergeNormalizedGeometries(bucket.geometries),
    });
  }

  return { kind: k, staticParts, animParts };
}

export function getTechTemplate(kind) {
  const k = TECH_RECIPES[kind] ? kind : 'jumppad';
  let tpl = _templateCache.get(k);
  if (!tpl) {
    tpl = _buildTechTemplate(k);
    _templateCache.set(k, tpl);
  }
  return tpl;
}

function _getPooledMaterial(cacheKey, factory) {
  let mat = _pooledMaterials.get(cacheKey);
  if (!mat) {
    mat = factory();
    _pooledMaterials.set(cacheKey, mat);
  }
  return mat;
}

function _resolveMaterial(kind, matKey, mats) {
  if (matKey === 'dark') {
    return mats?.hullDark || _getPooledMaterial('fallback:dark', () => new THREE.MeshBasicMaterial({ color: 0x262038 }));
  }
  if (matKey === 'hull') {
    return mats?.hull || _getPooledMaterial('fallback:hull', () => new THREE.MeshBasicMaterial({ color: 0xded6ec }));
  }
  if (matKey === 'rust') {
    return mats?.rust || _getPooledMaterial('fallback:rust', () => new THREE.MeshBasicMaterial({ color: 0xc25d52 }));
  }
  if (matKey === 'canopy') {
    return mats?.canopy || _getPooledMaterial('fallback:canopy', () => new THREE.MeshBasicMaterial({
      color: 0x56c8dc, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide,
    }));
  }
  const col = TECH_RECIPES[kind]?.color || 0x8ef4ff;
  if (matKey === 'glow') {
    return _getPooledMaterial(`glow:${col}`, () => new THREE.MeshBasicMaterial({ color: col, fog: false }));
  }
  if (matKey === 'aura') {
    return _getPooledMaterial(`aura:${col}`, () => new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide,
    }));
  }
  if (matKey === 'pylonDome') {
    return _getPooledMaterial('pylonDome', () => new THREE.MeshBasicMaterial({
      color: TECH_RECIPES.pylon.color, wireframe: true, transparent: true, opacity: 0.22, depthWrite: false,
    }));
  }
  if (matKey === 'habDome') {
    return _getPooledMaterial('habDome', () => new THREE.MeshBasicMaterial({
      color: 0xe6e0f5, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide,
    }));
  }
  if (matKey === 'habWire') {
    return _getPooledMaterial('habWire', () => new THREE.MeshBasicMaterial({
      color: TECH_RECIPES.hab.color, wireframe: true, transparent: true, opacity: 0.35, depthWrite: false,
    }));
  }
  if (matKey === 'habLantern') {
    return _getPooledMaterial('habLantern', () => new THREE.MeshBasicMaterial({ color: 0xffd28a, fog: false }));
  }
  return _getPooledMaterial(`glow:${col}`, () => new THREE.MeshBasicMaterial({ color: col, fog: false }));
}

export function buildTechMesh(kind, mats) {
  const g = new THREE.Group();
  const tpl = getTechTemplate(kind);
  for (const part of tpl.staticParts) {
    const mesh = new THREE.Mesh(part.geometry, _resolveMaterial(tpl.kind, part.matKey, mats));
    if (part.layer === 1) mesh.layers.set(1);
    g.add(mesh);
  }
  if (tpl.kind === 'turret') {
    const yawHead = new THREE.Group();
    yawHead.position.y = 1.56;
    for (const part of tpl.animParts) {
      const mesh = new THREE.Mesh(part.geometry, _resolveMaterial(tpl.kind, part.matKey, mats));
      if (part.layer === 1) mesh.layers.set(1);
      yawHead.add(mesh);
    }
    g.add(yawHead);
    g.userData.turretYaw = yawHead;
  } else if (tpl.animParts.length >= 1) {
    for (const part of tpl.animParts) {
      const mesh = new THREE.Mesh(part.geometry, _resolveMaterial(tpl.kind, part.matKey, mats));
      mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
      mesh.rotation.set(part.rot[0], part.rot[1], part.rot[2]);
      mesh.scale.set(part.scale[0], part.scale[1], part.scale[2]);
      if (part.layer === 1) mesh.layers.set(1);
      g.add(mesh);
      if (!g.userData.spin) g.userData.spin = mesh;
    }
  }
  return g;
}

function makeObstacleFor(kind, mesh) {
  if (kind === 'foundation') {
    return { x0: -2, x1: 2, z0: -2, z1: 2, y0: -2, y1: 1.6, zone: 'outdoors', surface: 'deck', frame: mesh };
  }
  if (kind === 'wall') {
    return { x0: -2, x1: 2, z0: -0.22, z1: 0.22, y0: 0, y1: 3.25, zone: 'outdoors', surface: 'hull', frame: mesh };
  }
  if (kind === 'ramp') {
    return {
      x0: -2, x1: 2, z0: -2, z1: 2, y0: -1, y1: 1.65,
      zone: 'outdoors', surface: 'deck', frame: mesh,
      span(_lx, lz) {
        const u = Math.max(0, Math.min(1, (2 - lz) / 4));
        return { y0: -1, y1: 0.05 + u * 1.55 };
      },
    };
  }
  if (kind === 'roof') {
    return { x0: -2.1, x1: 2.1, z0: -2.1, z1: 2.1, y0: 2.95, y1: 3.3, zone: 'outdoors', surface: 'deck', frame: mesh };
  }
  if (kind === 'hab') {
    return { x: 0, z: 0, r: 4.8, y0: -1, y1: 0.35, zone: 'outdoors', surface: 'deck', frame: mesh };
  }
  if (kind === 'door') {
    return {
      x0: -2, x1: 2, z0: -0.22, z1: 0.22, y0: 0, y1: 3.25,
      zone: 'outdoors', surface: 'hull', frame: mesh,
      span(lx) {
        if (Math.abs(lx) < 0.94 && (mesh.userData.doorOpen || 0) > 0.55) {
          return { y0: 2.52, y1: 3.25 };
        }
        return { y0: 0, y1: 3.25 };
      },
    };
  }
  if (kind === 'teleporter') {
    return { x: 0, z: 0, r: 2.2, y0: -1, y1: 0.32, zone: 'outdoors', surface: 'deck', frame: mesh };
  }
  return null;
}

function storedTech({ kind, pos, yaw = 0, stored = null }) {
  const out = { kind, x: +pos.x.toFixed(2), z: +pos.z.toFixed(2) };
  if (Number.isFinite(yaw) && Math.abs(yaw) > 0.001) out.yaw = +yaw.toFixed(3);
  if (Number.isFinite(pos.y)) out.y = +pos.y.toFixed(2);
  if (kind === 'silo' && stored) {
    const sq = Math.max(0, Math.min(SILO_CAP.quartz, Math.floor(stored.quartz || 0)));
    const sg = Math.max(0, Math.min(SILO_CAP.sungold, Math.floor(stored.sungold || 0)));
    if (sq > 0) out.sq = sq;
    if (sg > 0) out.sg = sg;
  }
  return out;
}

export class BaseBuilder {
  constructor(scene, { mats = null, ground = () => 0, persist = true, obstacles = null, onObstaclesChange = null, onEvent = null } = {}) {
    this.mats = mats;
    this.ground = ground;
    this.persist = persist;
    this.obstacles = obstacles;
    this.onObstaclesChange = onObstaclesChange;
    this.onEvent = onEvent;
    this.group = new THREE.Group();
    scene?.add(this.group);

    registerTechTemplateOwner(this);
    this._disposed = false;
    this._pools = new Map();
    this._animMat = new THREE.Matrix4();
    this._worldMat = new THREE.Matrix4();
    this._scratchPos = new THREE.Vector3();
    this._scratchScale = new THREE.Vector3(1, 1, 1);
    this._scratchQuat = new THREE.Quaternion();
    this._scratchEuler = new THREE.Euler(0, 0, 0, 'XYZ');

    // Single pooled LineSegments for Crystal Power Conduit links (layer 1, un-inked)
    const maxLinks = MAX_ITEMS * 2;
    const linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxLinks * 6), 3));
    linkGeo.setDrawRange(0, 0);
    this.powerLines = new THREE.LineSegments(
      linkGeo,
      new THREE.LineBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.powerLines.layers.set(1);
    this.powerLines.frustumCulled = false;
    this.group.add(this.powerLines);

    this.items = []; // { id, kind, pos, yaw, mesh, obstacle, powered, timer, fireCool, fullCool }
    this._padCool = 0;
    this._nextId = 0;
    this._powerDirty = true;
    this._muzzle = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._onStorage = null;
    this.syncFromStorage();
    if (this.persist && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this._onStorage = (event) => {
        if (event.key === STORAGE_KEY || event.key === null) this.syncFromStorage();
      };
      window.addEventListener('storage', this._onStorage);
    }
  }

  get maxItems() { return MAX_ITEMS; }

  _getPool(kind) {
    let pool = this._pools.get(kind);
    if (pool) return pool;
    const template = getTechTemplate(kind);
    const makeBatch = (part) => {
      const im = new THREE.InstancedMesh(part.geometry, _resolveMaterial(template.kind, part.matKey, this.mats), MAX_ITEMS);
      im.count = 0;
      im.visible = false;
      if (part.layer === 1) im.layers.set(1);
      this.group.add(im);
      return { mesh: im, part };
    };
    pool = {
      kind: template.kind,
      template,
      items: [],
      staticBatches: template.staticParts.map(makeBatch),
      animBatches: template.animParts.map(makeBatch),
    };
    this._pools.set(kind, pool);
    return pool;
  }

  _syncPoolBounds(pool) {
    const count = pool.items.length;
    const visible = count > 0;
    for (const batch of pool.staticBatches) {
      batch.mesh.count = count;
      batch.mesh.visible = visible;
      batch.mesh.instanceMatrix.needsUpdate = true;
      if (visible) batch.mesh.computeBoundingSphere();
    }
    for (const batch of pool.animBatches) {
      batch.mesh.count = count;
      batch.mesh.visible = visible;
      batch.mesh.instanceMatrix.needsUpdate = true;
      if (visible) {
        batch.mesh.computeBoundingSphere();
        if (batch.mesh.boundingSphere) batch.mesh.boundingSphere.radius += 1.5;
      }
    }
  }

  _writeItemSlot(pool, item, slot) {
    item.mesh.updateMatrix();
    const baseMat = item.mesh.matrix;
    for (const batch of pool.staticBatches) {
      batch.mesh.setMatrixAt(slot, baseMat);
    }
    for (const batch of pool.animBatches) {
      const { pos, rot, scale, anim } = batch.part;
      this._scratchPos.set(pos[0], pos[1], pos[2]);
      const ry = anim === 'turretYaw' ? (item._turretYaw || 0) : rot[1];
      this._scratchEuler.set(rot[0], ry, rot[2], 'XYZ');
      this._scratchQuat.setFromEuler(this._scratchEuler);
      this._scratchScale.set(scale[0], scale[1], scale[2]);
      this._animMat.compose(this._scratchPos, this._scratchQuat, this._scratchScale);
      this._worldMat.multiplyMatrices(baseMat, this._animMat);
      batch.mesh.setMatrixAt(slot, this._worldMat);
    }
  }

  _addToPool(item) {
    const pool = this._getPool(item.kind);
    const slot = pool.items.length;
    pool.items.push(item);
    item._slot = slot;
    this._writeItemSlot(pool, item, slot);
    this._syncPoolBounds(pool);
  }

  _copyPoolSlot(pool, fromSlot, toSlot) {
    for (const batch of pool.staticBatches) {
      batch.mesh.getMatrixAt(fromSlot, this._worldMat);
      batch.mesh.setMatrixAt(toSlot, this._worldMat);
    }
    for (const batch of pool.animBatches) {
      batch.mesh.getMatrixAt(fromSlot, this._worldMat);
      batch.mesh.setMatrixAt(toSlot, this._worldMat);
    }
  }

  _removeFromPool(item) {
    const pool = this._pools.get(item.kind);
    if (!pool) return;
    const slot = item._slot;
    if (slot == null || slot < 0 || slot >= pool.items.length || pool.items[slot] !== item) return;
    const lastSlot = pool.items.length - 1;
    const last = pool.items.pop();
    if (last !== item) {
      pool.items[slot] = last;
      last._slot = slot;
      this._copyPoolSlot(pool, lastSlot, slot);
    }
    item._slot = -1;
    this._syncPoolBounds(pool);
  }

  _clearPools() {
    for (const pool of this._pools.values()) {
      for (const item of pool.items) item._slot = -1;
      pool.items.length = 0;
      for (const batch of pool.staticBatches) {
        batch.mesh.count = 0;
        batch.mesh.visible = false;
      }
      for (const batch of pool.animBatches) {
        batch.mesh.count = 0;
        batch.mesh.visible = false;
      }
    }
  }

  setObstacles(obstacles, onObstaclesChange = null) {
    if (this.obstacles === obstacles) return;
    this.obstacles = obstacles;
    if (onObstaclesChange) this.onObstaclesChange = onObstaclesChange;
    if (this.obstacles) {
      for (const item of this.items) {
        if (item.obstacle && !this.obstacles.includes(item.obstacle)) {
          this.obstacles.push(item.obstacle);
        }
      }
      this.onObstaclesChange?.();
    }
  }

  _attachObstacle(item) {
    if (!item.obstacle || !this.obstacles) return;
    if (!this.obstacles.includes(item.obstacle)) {
      this.obstacles.push(item.obstacle);
      this.onObstaclesChange?.();
    }
  }

  _detachObstacle(item) {
    if (!item.obstacle || !this.obstacles) return;
    const idx = this.obstacles.indexOf(item.obstacle);
    if (idx !== -1) {
      this.obstacles.splice(idx, 1);
      this.onObstaclesChange?.();
    }
  }

  canAfford(kind, pack) {
    const r = TECH_RECIPES[kind];
    if (!r || !pack) return false;
    return Object.entries(r.cost).every(([it, qty]) => (pack.count?.(it) ?? 0) >= qty);
  }

  deploy(kind, pos, pack = null, { replaceOldest = false, expectedOldestId = null, yaw = 0, y = null } = {}) {
    const r = TECH_RECIPES[kind];
    if (!r) return null;
    this.syncFromStorage();
    if (this.items.length >= MAX_ITEMS) {
      if (!replaceOldest) return null;
      if (expectedOldestId != null && this.items[0]?.id !== expectedOldestId) return null;
    }
    if (pack) {
      pack.codex?.syncFromStorage?.();
      if (!this.canAfford(kind, pack)) return null;
      for (const [it, qty] of Object.entries(r.cost)) {
        if (typeof pack.drop === 'function') pack.drop(it, qty);
        else pack.take?.(it, qty);
      }
    }
    if (this.items.length >= MAX_ITEMS) {
      const old = this.items.shift();
      this._detachObstacle(old);
      this._removeFromPool(old);
      this.group.remove(old.mesh);
    }
    const rec = this._buildItem(kind, pos.x, pos.z, y, yaw);
    this.group.add(rec.mesh);
    this._addToPool(rec);
    this._attachObstacle(rec);
    this.items.push(rec);
    this._powerDirty = true;
    this._save();
    this.onEvent?.('deploy', rec);
    return rec;
  }

  remove(id) {
    this.syncFromStorage();
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const [removed] = this.items.splice(idx, 1);
    this._detachObstacle(removed);
    this._removeFromPool(removed);
    this.group.remove(removed.mesh);
    this._powerDirty = true;
    this._save();
    this.onEvent?.('remove', removed);
    return removed;
  }

  dismantle(id, pack = null) {
    const removed = this.remove(id);
    if (!removed) return null;
    const refunded = {};
    const cost = TECH_RECIPES[removed.kind]?.cost || {};
    if (pack) {
      for (const [it, qty] of Object.entries(cost)) {
        const back = Math.max(1, Math.floor(qty * 0.75));
        const took = typeof pack.add === 'function' ? pack.add(it, back) : 0;
        if (took > 0) refunded[it] = took;
      }
    }
    return { removed, refunded };
  }

  _buildItem(kind, x, z, y = null, yaw = 0, extra = null) {
    const groundY = Number.isFinite(y) ? y : this.ground(x, z);
    const pos = new THREE.Vector3(x, groundY, z);
    const mesh = new THREE.Object3D();
    mesh.position.copy(pos);
    mesh.rotation.y = yaw || 0;
    mesh.userData.doorOpen = 0;
    mesh.updateMatrixWorld(true);
    const obstacle = makeObstacleFor(kind, mesh);
    const stored = kind === 'silo'
      ? {
        quartz: Math.max(0, Math.min(SILO_CAP.quartz, Math.floor(extra?.sq || 0))),
        sungold: Math.max(0, Math.min(SILO_CAP.sungold, Math.floor(extra?.sg || 0))),
      }
      : null;
    return {
      id: `${kind}-${this._nextId++}`,
      kind,
      pos,
      yaw: yaw || 0,
      mesh,
      obstacle,
      powered: false,
      gridId: 0,
      doorOpen: 0,
      stored,
      timer: 0,
      fireCool: 0,
      fullCool: 0,
      _slot: -1,
      _turretYaw: 0,
    };
  }

  _rebuildPowerGrid() {
    this._powerDirty = false;
    const reactors = this.items.filter((i) => i.kind === 'reactor');
    const relays = this.items.filter((i) => i.kind === 'relay');
    for (const i of this.items) {
      i.powered = false;
      i.gridId = 0;
    }
    const attr = this.powerLines.geometry.attributes.position;
    let segs = 0;
    const maxSegs = Math.floor(attr.count / 2);
    const linkY = (item) => item.pos.y + (item.kind === 'reactor' ? 2.65 : item.kind === 'relay' ? 3.5 : 1.6);
    const pushLine = (a, b) => {
      if (segs >= maxSegs) return;
      const o = segs * 2;
      attr.setXYZ(o, a.pos.x, linkY(a), a.pos.z);
      attr.setXYZ(o + 1, b.pos.x, linkY(b), b.pos.z);
      segs++;
    };

    // Multi-hop BFS from every Reactor through Power Relay Masts
    const sources = [];
    let nextGrid = 1;
    const visited = new Set();
    for (const r of reactors) {
      if (visited.has(r)) continue;
      const gid = nextGrid++;
      const queue = [r];
      visited.add(r);
      r.powered = true;
      r.gridId = gid;
      sources.push(r);
      while (queue.length) {
        const cur = queue.shift();
        for (const rel of relays) {
          if (visited.has(rel)) continue;
          if (cur.pos.distanceTo(rel.pos) <= POWER_RANGE) {
            visited.add(rel);
            rel.powered = true;
            rel.gridId = gid;
            sources.push(rel);
            queue.push(rel);
            pushLine(cur, rel);
          }
        }
        for (const otherR of reactors) {
          if (visited.has(otherR)) continue;
          if (cur.pos.distanceTo(otherR.pos) <= POWER_RANGE) {
            visited.add(otherR);
            otherR.powered = true;
            otherR.gridId = gid;
            sources.push(otherR);
            queue.push(otherR);
            pushLine(cur, otherR);
          }
        }
      }
    }

    // Power every consumer within POWER_RANGE of any energized Reactor or Relay
    for (const src of sources) {
      for (const node of this.items) {
        if (!POWERED_KINDS.has(node.kind)) continue;
        if (src.pos.distanceTo(node.pos) > POWER_RANGE) continue;
        node.powered = true;
        if (!node.gridId) node.gridId = src.gridId;
        pushLine(src, node);
      }
    }
    this.powerLines.geometry.setDrawRange(0, segs * 2);
    attr.needsUpdate = true;
  }

  _save() {
    if (!this.persist) return;
    const data = this.items.map(storedTech);
    const res = storage.setJSON(STORAGE_KEY, data);
    if (res.ok) this._stored = res.raw;
  }

  syncFromStorage() {
    if (!this.persist) return;
    const rawRes = storage.getItem(STORAGE_KEY);
    if (!rawRes.ok) return;
    const raw = rawRes.value;
    if (raw === this._stored) return;
    let saved = [];
    if (raw) {
      try {
        saved = JSON.parse(raw);
      } catch {
        return;
      }
    }
    if (!Array.isArray(saved)) return;

    const remaining = this.items.map((item) => ({ item, ...storedTech(item) }));
    const next = [];
    for (const data of saved.slice(0, MAX_ITEMS)) {
      if (!TECH_RECIPES[data?.kind] || !Number.isFinite(data.x) || !Number.isFinite(data.z)) continue;
      const yaw = Number.isFinite(data.yaw) ? data.yaw : 0;
      const y = Number.isFinite(data.y) ? data.y : null;
      const match = remaining.findIndex(({ kind, x, z }) => kind === data.kind && x === data.x && z === data.z);
      if (match !== -1) {
        const existing = remaining.splice(match, 1)[0].item;
        if (existing.kind === 'silo' && existing.stored) {
          existing.stored.quartz = Math.max(0, Math.min(SILO_CAP.quartz, Math.floor(data.sq || 0)));
          existing.stored.sungold = Math.max(0, Math.min(SILO_CAP.sungold, Math.floor(data.sg || 0)));
        }
        next.push(existing);
        continue;
      }
      next.push(this._buildItem(data.kind, data.x, data.z, y, yaw, data));
    }
    for (const { item } of remaining) {
      this._detachObstacle(item);
      this._removeFromPool(item);
      this.group.remove(item.mesh);
    }
    for (const item of next) {
      if (item.mesh.parent !== this.group) this.group.add(item.mesh);
      if (item._slot < 0) this._addToPool(item);
      this._attachObstacle(item);
    }
    this.items.splice(0, this.items.length, ...next);
    this._powerDirty = true;
    this._stored = raw;
  }

  clearAll() {
    for (const o of this.items) {
      this._detachObstacle(o);
      this.group.remove(o.mesh);
    }
    this._clearPools();
    this.items.length = 0;
    this._powerDirty = true;
    this.powerLines.geometry.setDrawRange(0, 0);
    if (this.persist) {
      const res = storage.removeItem(STORAGE_KEY);
      if (res.ok) this._stored = null;
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    if (this._onStorage && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', this._onStorage);
      this._onStorage = null;
    }
    for (const o of this.items) {
      this._detachObstacle(o);
      this.group.remove(o.mesh);
      o._slot = -1;
    }
    this.items.length = 0;
    for (const pool of this._pools.values()) {
      pool.items.length = 0;
      for (const batch of pool.staticBatches) {
        this.group.remove(batch.mesh);
        batch.mesh.dispose();
      }
      for (const batch of pool.animBatches) {
        this.group.remove(batch.mesh);
        batch.mesh.dispose();
      }
    }
    this._pools.clear();
    if (this.powerLines) {
      this.group.remove(this.powerLines);
      this.powerLines.geometry.dispose();
      this.powerLines.material.dispose();
      this.powerLines = null;
    }
    this.group.parent?.remove(this.group);
    releaseTechTemplateOwner(this);
  }

  update(dt, t, { visible = true, controls = null, gear = null, rover = null, speeder = null, pack = null, wardens = null, encounters = null, deposits = null, geysers = null, visorScanner = null, stormSurge = false, turretElement = null, onLaunch = null, onHarvest = null, onPackFull = null, onTurretFire = null, onDoorSlide = null, onSiloFill = null } = {}) {
    this.group.visible = visible;
    if (!visible || dt <= 0) return;
    if (this._powerDirty) this._rebuildPowerGrid();
    if (this._padCool > 0) this._padCool = Math.max(0, this._padCool - dt);

    const activeVeh = controls?.mode === 'drive' ? (speeder && controls.vehicle === speeder ? speeder : rover) : null;
    const refPos = activeVeh ? activeVeh.group.position : controls?.pos;

    for (const o of this.items) {
      const surgeMul = o.powered && stormSurge ? 1.5 : 1;
      const pMul = (o.powered ? 1.5 : 1) * surgeMul;
      const pool = this._pools.get(o.kind);
      if (pool && pool.animBatches.length > 0 && o._slot >= 0) {
        const firstPart = pool.animBatches[0].part;
        if (firstPart.anim === 'spin') {
          const { pos, rot, scale } = firstPart;
          this._scratchPos.set(pos[0], pos[1], pos[2]);
          this._scratchEuler.set(rot[0], rot[1], rot[2], 'XYZ');
          this._scratchScale.set(scale[0], scale[1], scale[2]);
          if (o.kind === 'jumppad') this._scratchPos.y = 0.55 + ((t * 1.1) % 1) * 1.3;
          else if (o.kind === 'reactor') this._scratchEuler.y = t * 1.8;
          else if (o.kind === 'relay') this._scratchEuler.z = t * (o.powered ? 3.2 : 0.7);
          else if (o.kind === 'teleporter') this._scratchEuler.z = t * (o.powered ? 2.4 : 1.1);
          else if (o.kind === 'geobay') this._scratchEuler.z = t * (o.powered ? 2.2 : 0.9);
          else if (o.kind === 'scanner') this._scratchEuler.y = t * (o.powered ? 2.6 : 0.8);
          else if (o.kind === 'pad') this._scratchScale.setScalar(0.95 + Math.sin(t * 2.5) * 0.05);
          else if (o.kind === 'miner') {
            const ready = (o.timer ?? 0) >= 18;
            this._scratchEuler.y = t * (ready ? 9.5 : 4.5 * pMul);
            if (ready) {
              this._scratchPos.y += Math.sin(t * 6.5) * 0.14;
              this._scratchScale.multiplyScalar(1.12 + 0.08 * Math.sin(t * 8.0));
            }
          }
          else this._scratchEuler.y = t * 1.4;
          this._scratchQuat.setFromEuler(this._scratchEuler);
          this._animMat.compose(this._scratchPos, this._scratchQuat, this._scratchScale);
          this._worldMat.multiplyMatrices(o.mesh.matrix, this._animMat);
          const im = pool.animBatches[0].mesh;
          im.setMatrixAt(o._slot, this._worldMat);
          im.instanceMatrix.needsUpdate = true;
        } else if (firstPart.anim === 'doorLeft') {
          const distToDoor = refPos ? Math.hypot(refPos.x - o.pos.x, refPos.z - o.pos.z) : 99;
          const wantOpen = distToDoor < 4.6 ? 1 : 0;
          const wasOpen = o.doorOpen > 0.5;
          o.doorOpen = Math.max(0, Math.min(1, o.doorOpen + (wantOpen ? 1 : -1) * dt * 4.5));
          o.mesh.userData.doorOpen = o.doorOpen;
          const nowOpen = o.doorOpen > 0.5;
          if (nowOpen !== wasOpen) onDoorSlide?.(o, nowOpen);
          const slide = o.doorOpen * 0.78;
          for (const batch of pool.animBatches) {
            const { pos, rot, scale, anim } = batch.part;
            const dx = anim === 'doorLeft' ? -slide : slide;
            this._scratchPos.set(pos[0] + dx, pos[1], pos[2]);
            this._scratchEuler.set(rot[0], rot[1], rot[2], 'XYZ');
            this._scratchQuat.setFromEuler(this._scratchEuler);
            this._scratchScale.set(scale[0], scale[1], scale[2]);
            this._animMat.compose(this._scratchPos, this._scratchQuat, this._scratchScale);
            this._worldMat.multiplyMatrices(o.mesh.matrix, this._animMat);
            batch.mesh.setMatrixAt(o._slot, this._worldMat);
            batch.mesh.instanceMatrix.needsUpdate = true;
          }
        } else if (firstPart.anim === 'siloFill') {
          const { pos, rot } = firstPart;
          const totalCap = SILO_CAP.quartz + SILO_CAP.sungold;
          const totalNow = (o.stored?.quartz || 0) + (o.stored?.sungold || 0);
          const ratio = Math.max(0.06, Math.min(1, totalNow / totalCap));
          this._scratchPos.set(pos[0], pos[1], pos[2]);
          this._scratchEuler.set(rot[0], t * 0.6, rot[2], 'XYZ');
          this._scratchQuat.setFromEuler(this._scratchEuler);
          this._scratchScale.set(1, ratio, 1);
          this._animMat.compose(this._scratchPos, this._scratchQuat, this._scratchScale);
          this._worldMat.multiplyMatrices(o.mesh.matrix, this._animMat);
          const im = pool.animBatches[0].mesh;
          im.setMatrixAt(o._slot, this._worldMat);
          im.instanceMatrix.needsUpdate = true;
        }
      }

      if (o.kind === 'turret') {
        if (o.fireCool > 0) o.fireCool = Math.max(0, o.fireCool - dt);
        let best = null, bestD = TURRET_RANGE, bestTagged = false, isWarden = false;
        const consider = (candidate, wardenFlag) => {
          const d = o.pos.distanceTo(candidate.pos);
          if (d >= TURRET_RANGE) return;
          const tagged = Boolean(visorScanner?.isTagged?.(candidate.foe ?? candidate));
          if ((tagged && !bestTagged) || (tagged === bestTagged && d < bestD)) {
            bestD = d;
            best = candidate;
            bestTagged = tagged;
            isWarden = wardenFlag;
          }
        };
        if (wardens?.members) {
          for (const w of wardens.members) {
            if (w.dead || (!w.site?.hostile && !w.site?.warned)) continue;
            consider(w, true);
          }
        }
        const extra = encounters?.getTargets?.();
        if (extra) {
          for (const foe of extra) {
            if (foe.dead) continue;
            consider(foe, false);
          }
        }
        if (best) {
          const worldYaw = Math.atan2(best.pos.x - o.pos.x, best.pos.z - o.pos.z);
          o._turretYaw = worldYaw - (o.yaw || 0);
          if (pool && pool.animBatches.length > 0 && o._slot >= 0) {
            this._scratchPos.set(0, 1.56, 0);
            this._scratchEuler.set(0, o._turretYaw, 0, 'XYZ');
            this._scratchQuat.setFromEuler(this._scratchEuler);
            this._scratchScale.set(1, 1, 1);
            this._animMat.compose(this._scratchPos, this._scratchQuat, this._scratchScale);
            this._worldMat.multiplyMatrices(o.mesh.matrix, this._animMat);
            for (const batch of pool.animBatches) {
              batch.mesh.setMatrixAt(o._slot, this._worldMat);
              batch.mesh.instanceMatrix.needsUpdate = true;
            }
          }
          if (o.fireCool <= 0) {
            const stormArc = Boolean(o.powered && stormSurge);
            const element = o.powered ? (turretElement || (stormArc ? 'arc' : null)) : null;
            o.fireCool = stormArc ? 0.28 : o.powered ? 0.36 : 0.55;
            if (isWarden) {
              wardens.damage(best, 18);
              if (element === 'cryo') best.cryoT = Math.max(best.cryoT || 0, 3.0);
              else if (element === 'solar') best.burnT = Math.max(best.burnT || 0, 3.0);
              else if (element === 'void') best.voidT = Math.max(best.voidT || 0, 3.0);
              else if (element === 'arc') best.primed = Math.max(best.primed || 0, 4.5);
            } else {
              best.damage?.(18, { element });
            }
            let arcChainPos = null;
            if (stormArc) {
              // Storm-surged powered turrets arc-chain lightning to a nearby second hostile!
              let second = null, secD = 16, secWarden = false;
              if (wardens?.members) {
                for (const w of wardens.members) {
                  if (w.dead || w === best) continue;
                  const d = w.pos.distanceTo(best.pos);
                  if (d < secD) { secD = d; second = w; secWarden = true; }
                }
              }
              if (extra) {
                for (const f of extra) {
                  if (f.dead || f === best) continue;
                  const d = f.pos.distanceTo(best.pos);
                  if (d < secD) { secD = d; second = f; secWarden = false; }
                }
              }
              if (second) {
                if (secWarden) wardens.damage(second, 12);
                else second.damage?.(12, { element: 'arc' });
                arcChainPos = second.pos.clone();
              }
            }
            this._muzzle.set(o.pos.x, o.pos.y + 1.65, o.pos.z);
            this._target.copy(best.pos);
            onTurretFire?.(this._muzzle.clone(), this._target.clone(), o, { element, stormArc, tagged: bestTagged, arcChainPos });
          }
        }
        continue;
      }

      if (o.kind === 'miner') {
        if (o.fullCool > 0) o.fullCool = Math.max(0, o.fullCool - dt);
        o.timer = Math.min(18, o.timer + dt * pMul);
        const playerNear = Boolean(refPos && Math.hypot(refPos.x - o.pos.x, refPos.z - o.pos.z) < 12);
        if (o.timer >= 18) {
          const hotspot = hotspotMultiplier(o.pos, { deposits, geysers });
          const scannerBoost = this.items.some((s) => s.kind === 'scanner' && s.powered && s.pos.distanceTo(o.pos) <= POWER_RANGE) ? 1.25 : 1;
          const mult = (gear?.skillMods?.yieldMul || 1) * hotspot * scannerBoost;
          const want = Math.round(5 * mult);
          let harvestedDirect = false;
          if (playerNear && pack) {
            const qRoom = typeof pack.room === 'function' ? pack.room('quartz') : want;
            const gRoom = typeof pack.room === 'function' ? pack.room('sungold') : want;
            if (qRoom > 0 || gRoom > 0) {
              const q = pack.add('quartz', want);
              const g = pack.add('sungold', want);
              if (q || g) {
                o.timer = 0;
                o.fullCool = 0;
                harvestedDirect = true;
                onHarvest?.({ quartz: q, sungold: g }, o);
              }
            }
          }
          if (!harvestedDirect) {
            // Auto-pipe to a linked Resource Silo on the same power grid or within POWER_RANGE
            const silo = this._findLinkedSilo(o);
            if (silo) {
              const qAdd = Math.min(want, SILO_CAP.quartz - silo.stored.quartz);
              const gAdd = Math.min(want, SILO_CAP.sungold - silo.stored.sungold);
              if (qAdd > 0 || gAdd > 0) {
                silo.stored.quartz += qAdd;
                silo.stored.sungold += gAdd;
                o.timer = 0;
                o.fullCool = 0;
                this._save();
                onSiloFill?.({ quartz: qAdd, sungold: gAdd }, silo, o);
                harvestedDirect = true;
              }
            }
          }
          if (!harvestedDirect && playerNear && pack && (o.fullCool || 0) <= 0) {
            o.fullCool = 12;
            onPackFull?.(o);
          }
        }
        continue;
      }
      if (!refPos) continue;
      const d = Math.hypot(refPos.x - o.pos.x, refPos.z - o.pos.z);
      const pylonR = 16 * (gear?.skillMods?.pylonRangeMul || 1);
      if (o.kind === 'pylon' && d < pylonR) {
        if (gear) gear.shield = Math.min(gear.shieldMax, gear.shield + dt * 26 * pMul);
        if (controls) {
          controls.jetFuel = Math.min(1, (controls.jetFuel ?? 1) + dt * 0.45 * pMul);
          controls.dashCharges = Math.min(controls.dashMax ?? 2, (controls.dashCharges ?? 0) + dt * 0.7 * pMul);
        }
      } else if (o.kind === 'hab' && d < 4.5) {
        if (gear) {
          gear.shield = Math.min(gear.shieldMax, gear.shield + dt * 35 * pMul);
          gear.heat = Math.max(0, (gear.heat ?? 0) - dt * 0.9 * pMul);
        }
      } else if (o.kind === 'pad' && d < 5.0) {
        if (activeVeh) activeVeh.boostFuel = Math.min(1, (activeVeh.boostFuel ?? 1) + dt * 0.85);
        if (controls) controls.jetFuel = Math.min(1, (controls.jetFuel ?? 1) + dt * 0.65);
      } else if (o.kind === 'geobay' && d < 7.5) {
        if (activeVeh) activeVeh.boostFuel = Math.min(1, (activeVeh.boostFuel ?? 1) + dt * 1.3 * pMul);
        if (gear) gear.shield = Math.min(gear.shieldMax, gear.shield + dt * 24 * pMul);
        if (controls) controls.jetFuel = Math.min(1, (controls.jetFuel ?? 1) + dt * 0.85 * pMul);
      } else if (o.kind === 'jumppad' && this._padCool <= 0) {
        if (controls?.mode === 'walk' && d < 2.1 && Math.abs(refPos.y - o.pos.y) < 1.6) {
          this._padCool = 0.9;
          controls.vy = 20.5;
          // Directional forward catapult momentum along travel/facing vector
          if (controls.vel) {
            const hSpd = Math.hypot(controls.vel.x, controls.vel.z);
            if (hSpd > 0.8) {
              const target = Math.min(34, hSpd + 6.5);
              controls.vel.x = (controls.vel.x / hSpd) * target;
              controls.vel.z = (controls.vel.z / hSpd) * target;
            } else if (Number.isFinite(controls.yaw)) {
              controls.vel.x += -Math.sin(controls.yaw) * 6.5;
              controls.vel.z += -Math.cos(controls.yaw) * 6.5;
            }
          }
          controls.grounded = false;
          controls.jetFlight = true;
          controls.jetFuel = 1;
          controls.dashCharges = controls.dashMax;
          controls.addParkourFlow?.('JUMP-PAD', 1);
          onLaunch?.(o, false);
        } else if (controls?.mode === 'drive' && activeVeh && d < 3.2 && activeVeh.airY <= 1.8) {
          this._padCool = 1.0;
          activeVeh.airborne = true;
          if ('jumpFlare' in activeVeh) activeVeh.jumpFlare = 0.5;
          activeVeh.vy = activeVeh.isSpeeder ? 17.5 : 14.5;
          activeVeh.airY = Math.max(activeVeh.airY, 0.35);
          activeVeh.surge?.(0.7, activeVeh.isSpeeder ? 12 : 8, 1);
          onLaunch?.(o, true);
        }
      }
    }
  }

  _findLinkedSilo(miner) {
    let best = null;
    let bestD = Infinity;
    for (const s of this.items) {
      if (s.kind !== 'silo' || !s.stored) continue;
      if (s.stored.quartz >= SILO_CAP.quartz && s.stored.sungold >= SILO_CAP.sungold) continue;
      const sameGrid = miner.gridId > 0 && s.gridId === miner.gridId;
      const d = miner.pos.distanceTo(s.pos);
      if (!sameGrid && d > POWER_RANGE) continue;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  // Player-deployed Outpost Beacons, Hab Domes & Harmonic Warp Gates eligible for Survey Map fast-travel.
  getFastTravelTargets() {
    const out = [];
    for (const o of this.items) {
      if (!o?.pos || (o.kind !== 'beacon' && o.kind !== 'hab' && o.kind !== 'teleporter')) continue;
      out.push({
        id: `base:${o.id}`,
        itemId: o.id,
        kind: o.kind,
        name: o.kind === 'beacon' ? 'Outpost Beacon' : o.kind === 'teleporter' ? 'Harmonic Warp Gate' : 'Habitation Dome',
        pos: o.pos,
        powered: Boolean(o.powered),
      });
    }
    return out;
  }

  // Collect stockpiled Quartz & Sungold from Resource Silos into pack.
  collectSilos(pack, { nearPos = null, maxDist = Infinity } = {}) {
    if (!pack) return { quartz: 0, sungold: 0, silos: 0 };
    let quartz = 0, sungold = 0, silos = 0;
    let dirty = false;
    for (const s of this.items) {
      if (s.kind !== 'silo' || !s.stored) continue;
      if (nearPos && Math.hypot(s.pos.x - nearPos.x, s.pos.z - nearPos.z) > maxDist) continue;
      const qGot = s.stored.quartz > 0 ? (pack.add?.('quartz', s.stored.quartz) ?? 0) : 0;
      const gGot = s.stored.sungold > 0 ? (pack.add?.('sungold', s.stored.sungold) ?? 0) : 0;
      if (qGot > 0 || gGot > 0) {
        s.stored.quartz = Math.max(0, s.stored.quartz - qGot);
        s.stored.sungold = Math.max(0, s.stored.sungold - gGot);
        quartz += qGot;
        sungold += gGot;
        silos++;
        dirty = true;
      }
    }
    if (dirty) this._save();
    return { quartz, sungold, silos };
  }

  nearestSilo(pos, maxDist = 5.5) {
    if (!pos) return null;
    let best = null, bestD = maxDist;
    for (const o of this.items) {
      if (o?.kind !== 'silo' || !o.pos) continue;
      const total = (o.stored?.quartz || 0) + (o.stored?.sungold || 0);
      if (total <= 0) continue;
      const d = Math.hypot(o.pos.x - pos.x, o.pos.z - pos.z);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }

  nearestTeleporter(pos, maxDist = 5.2) {
    if (!pos) return null;
    let best = null, bestD = maxDist;
    for (const o of this.items) {
      if (o?.kind !== 'teleporter' || !o.pos) continue;
      const d = Math.hypot(o.pos.x - pos.x, o.pos.z - pos.z);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }

  // Nearest deployed Habitation Dome within interactive terminal range.
  nearestHab(pos, maxDist = 4.5) {
    if (!pos) return null;
    let best = null, bestD = maxDist;
    for (const o of this.items) {
      if (o?.kind !== 'hab' || !o.pos) continue;
      const d = Math.hypot(o.pos.x - pos.x, o.pos.z - pos.z);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }
}
