import * as THREE from 'three';
import { noGlow } from './builder.js';
import { speckleTexture, screenTexture, stripeTexture, shipNameTexture, shipRegistryTexture, shipEmblemTexture } from './textures.js';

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
