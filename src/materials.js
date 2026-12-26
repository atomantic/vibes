import * as THREE from 'three';
import { noGlow } from './builder.js';
import { speckleTexture, screenTexture, stripeTexture, shipNameTexture, shipRegistryTexture, shipEmblemTexture } from './textures.js';

const DEFAULT_ON_BEFORE_COMPILE = THREE.Material.prototype.onBeforeCompile;

// Canonical string signature for a static Three.js material. Returns null for
// ShaderMaterial or materials with custom onBeforeCompile lacking a cache key.
export function materialSignature(m) {
  if (!m || Array.isArray(m) || m.isShaderMaterial || m.isRawShaderMaterial) return null;
  const cacheKey = typeof m.customProgramCacheKey === 'function' ? m.customProgramCacheKey() : '';
  if (!cacheKey && m.onBeforeCompile && m.onBeforeCompile !== DEFAULT_ON_BEFORE_COMPILE) return null;
  return [
    m.type,
    m.color ? m.color.getHex() : '-',
    m.emissive ? m.emissive.getHex() : '-',
    m.emissive ? Number(m.emissiveIntensity ?? 1).toFixed(4) : '-',
    m.transparent ? 1 : 0,
    Number(m.opacity ?? 1).toFixed(4),
    Number(m.alphaTest ?? 0).toFixed(4),
    m.side,
    m.depthWrite ? 1 : 0,
    m.depthTest ? 1 : 0,
    m.blending,
    m.blending === THREE.CustomBlending ? `${m.blendEquation}:${m.blendSrc}:${m.blendDst}:${m.blendSrcAlpha}:${m.blendDstAlpha}` : '-',
    m.vertexColors ? 1 : 0,
    m.map ? m.map.uuid : '-',
    m.alphaMap ? m.alphaMap.uuid : '-',
    m.gradientMap ? m.gradientMap.uuid : '-',
    m.fog ? 1 : 0,
    m.toneMapped ? 1 : 0,
    m.polygonOffset ? `${m.polygonOffsetFactor}:${m.polygonOffsetUnits}` : 0,
    m.wireframe ? 1 : 0,
    m.flatShading ? 1 : 0,
    cacheKey,
  ].join('|');
}

// Signature-based registry that reuses identical static materials instead of
// keeping duplicate clones. Materials in `exclude` are never deduplicated or
// registered as shared targets.
export function createMaterialRegistry(seedMaterials = [], { exclude = null } = {}) {
  const bySig = new Map();
  const register = (m) => {
    if (!m || Array.isArray(m) || exclude?.has(m)) return m;
    const sig = materialSignature(m);
    if (!sig) return m;
    if (!bySig.has(sig)) bySig.set(sig, m);
    return bySig.get(sig);
  };
  for (const item of seedMaterials) {
    if (Array.isArray(item)) {
      for (const sub of item) register(sub);
    } else {
      register(item);
    }
  }
  return {
    intern(m, { exclude: localExclude = null } = {}) {
      if (!m || Array.isArray(m) || exclude?.has(m) || localExclude?.has(m)) return m;
      const sig = materialSignature(m);
      if (!sig) return m;
      const existing = bySig.get(sig);
      if (existing) return existing;
      bySig.set(sig, m);
      return m;
    },
    signatureOf(m) {
      return materialSignature(m);
    },
    get size() {
      return bySig.size;
    },
  };
}

export function createMaterials(toon) {
  const speckle = speckleTexture(7, 90);
  const speckleLight = speckleTexture(11, 40);
  const groundSpeckle = speckleTexture(5, 140);
  groundSpeckle.repeat.set(70, 70);
  speckle.repeat.set(1, 1);
  speckleLight.repeat.set(2, 2);

  const basic = (params) => new THREE.MeshBasicMaterial(params);

  return {
    wall: toon.make({ color: 0xb6a3c6, map: speckleLight }),
    wall2: toon.make({ color: 0xa591ba }),
    panelDark: toon.make({ color: 0x7d6a92 }),
    frame: toon.make({ color: 0x5b4c6e }),
    floor: toon.make({ color: 0xcdc3d8, map: speckle }),
    ceiling: toon.make({ color: 0xab9bbf }),
    dark: toon.make({ color: 0x463b54 }),
    apron: toon.make({ color: 0x64557c }),
    door: toon.make({ color: 0x9684ad }),
    ledge: toon.make({ color: 0x8c7aa4 }),
    pipe: toon.make({ color: 0x9d8db2 }),
    screenBody: toon.make({ color: 0x2b2538 }),
    base: toon.make({ color: 0x6a5a7a }),
    ground: toon.make({ color: 0xe9dff0, map: groundSpeckle }),
    mesa: toon.make({ color: 0xeaa8d8 }),
    mesaFar: toon.make({ color: 0xe6b4e2 }),
    // Mesa bodies carry per-vertex colors (pale summit cap, darker base
    // strata); the mesh color is white so the baked colors pass through.
    mesaVertex: toon.make({ color: 0xffffff, vertexColors: true }),
    hull: toon.make({ color: 0xe9e5dc, map: speckleLight }),
    hullDark: toon.make({ color: 0xb7b1a6 }),
    shipHull: toon.make({ color: 0xe6edf7, map: speckleLight }),
    shipHullDark: toon.make({ color: 0x4f5c73 }),
    shipTeal: toon.make({ color: 0x49b2aa }),
    bedding: toon.make({ color: 0xd9d2e8 }),
    beddingAlt: toon.make({ color: 0x6f9aa8 }),
    cushion: toon.make({ color: 0x68839e }),
    woodLam: toon.make({ color: 0xb99276 }),
    plant: toon.make({ color: 0x4b9470 }),
    plantLight: toon.make({ color: 0x7bc28f }),
    rust: toon.make({ color: 0x9b3a33 }),
    rock: toon.make({ color: 0x8f859c }),
    crystal: basic({ color: 0xffa6e6 }),
    crystalCyan: basic({ color: 0x9df3ff }),
    sungold: basic({ color: 0xffc94d }),
    crystalScanned: basic({ color: 0x7fffe0 }),
    growLight: basic({ color: 0xffc8ff }),
    corePlasma: basic({ color: 0x7ef6ff }),
    coreRing: toon.make({ color: 0x5fd4cc, emissive: 0x246b68, emissiveIntensity: 0.45 }),
    dockField: basic({ color: 0x62f2e0, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
    beam: basic({ color: 0xfff3d4, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
    scanBeam: basic({ color: 0x7fe3ff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
    suitWhite: toon.make({ color: 0xeae6f5 }),
    suitVisor: basic({ color: 0xf4b96c }),
    greenLamp: basic({ color: 0x6cff8a }),
    amberLamp: basic({ color: 0xffc864 }),
    canopy: noGlow(basic({ color: 0x5c6c9c, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide })),
    engineGlow: basic({ color: 0xffa863 }),
    light: basic({ color: 0xd8f6ff }),
    lightWarm: basic({ color: 0xffe9c4 }),
    fixtureGlow: basic({ color: 0xfff0d4 }),
    cabinLight: toon.make({ color: 0xfff0d4, emissive: 0xffdfa8, emissiveIntensity: 0.9 }),
    redLamp: basic({ color: 0xff6a6a }),
    strobeLamp: basic({ color: 0xffffff }),
    glass: noGlow(basic({ color: 0xe9e2f7, transparent: true, opacity: 0.07, depthWrite: false })),
    stripes: noGlow(basic({ map: stripeTexture() })),
    shipName: noGlow(basic({ map: shipNameTexture(), transparent: true, depthWrite: false })),
    shipRegistry: noGlow(basic({ map: shipRegistryTexture(), transparent: true, depthWrite: false })),
    shipEmblem: noGlow(basic({ map: shipEmblemTexture(), transparent: true, depthWrite: false })),
    screens: [0, 1, 2].map((v) => basic({ map: screenTexture(31 + v * 7, v) })),
  };
}
