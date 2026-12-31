// Shared scene snapshotting, GPU resource disposal, and atomic rollback for
// staged lazy world mounts (exterior systems and surface world).

const MATERIAL_TEXTURE_KEYS = [
  'map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap',
  'envMap', 'gradientMap', 'lightMap', 'metalnessMap', 'normalMap',
  'roughnessMap', 'specularMap',
];

const EXTERIOR_CONTROL_KEYS = [
  'paceMul', 'jetBurn', 'jetPower', 'dashMax', 'dashCharges',
  'dashRecharge', 'launchMul', 'exoPower', 'blasterOut',
];

function createStagedMountRollback({
  scene: targetScene,
  interactables: targetInteractables = null,
  things: targetThings = null,
  preservedObjects = [],
  sharedMaterials = [],
  sharedTextures = [],
  compiledRealms: targetCompiledRealms = null,
  lightPool: targetLightPool = null,
  unpublish,
  trackShadowMaps = false,
  rollbackBeforeRegistries,
  rollbackAfterThings,
  rollbackAfterRegistries,
}) {
  const prevGeos = new Set();
  const prevMats = new Set();
  const prevTexs = new Set(sharedTextures.filter(Boolean));
  const collectMaterial = (mat) => {
    if (!mat || typeof mat !== 'object') return;
    if (Array.isArray(mat)) { for (const m of mat) collectMaterial(m); return; }
    if (prevMats.has(mat)) return;
    prevMats.add(mat);
    for (const k of MATERIAL_TEXTURE_KEYS) {
      const tex = mat[k];
      if (tex?.isTexture) prevTexs.add(tex);
    }
    if (mat.uniforms) {
      for (const u of Object.values(mat.uniforms)) {
        if (u?.value?.isTexture) prevTexs.add(u.value);
      }
    }
  };
  const collectSubtree = (root) => {
    if (!root) return;
    const visit = (obj) => {
      if (obj.geometry) prevGeos.add(obj.geometry);
      if (obj.material) collectMaterial(obj.material);
      if (trackShadowMaps && obj.shadow?.map) prevTexs.add(obj.shadow.map);
      if (Array.isArray(obj.children)) {
        for (const ch of obj.children) visit(ch);
      }
    };
    visit(root);
  };
  for (const m of sharedMaterials) collectMaterial(m);

  const existingChildrenByNode = new Map();
  const existingNodeState = new Map();
  const snapshotTree = (node) => {
    if (!node || existingChildrenByNode.has(node)) return;
    existingChildrenByNode.set(node, new Set(node.children ?? []));
    existingNodeState.set(node, {
      position: node.position?.clone?.() ?? null,
      quaternion: node.quaternion?.clone?.() ?? null,
      rotationOrder: node.rotation?.order ?? null,
      scale: node.scale?.clone?.() ?? null,
      visible: typeof node.visible === 'boolean' ? node.visible : undefined,
    });
    for (const ch of node.children ?? []) snapshotTree(ch);
  };
  snapshotTree(targetScene);
  collectSubtree(targetScene);
  const preservedParents = [];
  for (const obj of preservedObjects) {
    if (!obj) continue;
    preservedParents.push([obj, obj.parent ?? null]);
    snapshotTree(obj);
    collectSubtree(obj);
  }

  const prevInteractablesLen = targetInteractables ? targetInteractables.items.length : 0;
  const prevThingsKeys = targetThings ? new Set(targetThings.keys()) : null;
  const prevCompiledRealms = targetCompiledRealms ? new Set(targetCompiledRealms) : null;
  const prevLightDescriptors = targetLightPool?.descriptors ? new Set(targetLightPool.descriptors) : null;

  const disposeSubtree = (root, disposedGeos, disposedMats, disposedTexs) => {
    if (!root) return;
    const disposeMaterial = (mat) => {
      if (!mat || typeof mat !== 'object') return;
      if (Array.isArray(mat)) { for (const m of mat) disposeMaterial(m); return; }
      if (prevMats.has(mat) || disposedMats.has(mat)) return;
      disposedMats.add(mat);
      for (const k of MATERIAL_TEXTURE_KEYS) {
        const tex = mat[k];
        if (tex?.isTexture && !prevTexs.has(tex) && !disposedTexs.has(tex)) {
          disposedTexs.add(tex);
          tex.dispose?.();
        }
      }
      if (mat.uniforms) {
        for (const u of Object.values(mat.uniforms)) {
          const tex = u?.value;
          if (tex?.isTexture && !prevTexs.has(tex) && !disposedTexs.has(tex)) {
            disposedTexs.add(tex);
            tex.dispose?.();
          }
        }
      }
      mat.dispose?.();
    };
    const visit = (obj) => {
      if (obj.geometry && !prevGeos.has(obj.geometry) && !disposedGeos.has(obj.geometry)) {
        disposedGeos.add(obj.geometry);
        obj.geometry.dispose?.();
      }
      if (obj.material) disposeMaterial(obj.material);
      if (trackShadowMaps && obj.shadow?.map && !prevTexs.has(obj.shadow.map) && !disposedTexs.has(obj.shadow.map)) {
        disposedTexs.add(obj.shadow.map);
        obj.shadow.map.dispose?.();
      }
      if (Array.isArray(obj.children)) {
        for (const ch of obj.children) visit(ch);
      }
    };
    visit(root);
  };

  return () => {
    unpublish?.();
    // Restore reparented existing objects (e.g. playerRig.fpArms) before removing/disposing staged trees.
    for (const [obj, origParent] of preservedParents) {
      if (obj.parent !== origParent) {
        if (obj.parent) obj.parent.remove(obj);
        if (origParent) origParent.add(obj);
      }
    }
    const removedRoots = [];
    for (const [node, prevSet] of existingChildrenByNode) {
      if (!Array.isArray(node.children)) continue;
      for (const child of [...node.children]) {
        if (!prevSet.has(child)) {
          node.remove(child);
          removedRoots.push(child);
        }
      }
    }
    const disposedGeos = new Set();
    const disposedMats = new Set();
    const disposedTexs = new Set();
    for (const root of removedRoots) disposeSubtree(root, disposedGeos, disposedMats, disposedTexs);
    for (const [node, snap] of existingNodeState) {
      if (snap.position && node.position?.copy) node.position.copy(snap.position);
      if (snap.rotationOrder && node.rotation) node.rotation.order = snap.rotationOrder;
      if (snap.quaternion && node.quaternion?.copy) node.quaternion.copy(snap.quaternion);
      if (snap.scale && node.scale?.copy) node.scale.copy(snap.scale);
      if (snap.visible !== undefined) node.visible = snap.visible;
    }
    for (const [node] of existingNodeState) {
      if (!node.parent && typeof node.updateMatrixWorld === 'function') node.updateMatrixWorld(true);
    }
    rollbackBeforeRegistries?.();
    if (targetInteractables) targetInteractables.items.length = prevInteractablesLen;
    if (targetThings && prevThingsKeys) {
      for (const key of [...targetThings.keys()]) {
        if (!prevThingsKeys.has(key)) targetThings.delete(key);
      }
    }
    rollbackAfterThings?.();
    if (targetCompiledRealms && prevCompiledRealms) {
      targetCompiledRealms.clear();
      for (const k of prevCompiledRealms) targetCompiledRealms.add(k);
    }
    if (targetLightPool?.descriptors && prevLightDescriptors) {
      for (const desc of [...targetLightPool.descriptors]) {
        if (!prevLightDescriptors.has(desc)) targetLightPool.unregister?.(desc);
      }
    }
    rollbackAfterRegistries?.();
  };
}

export function runStagedExteriorMount({
  scene: targetScene,
  controls: targetControls,
  wildlife: targetWildlife,
  flightObstacles: targetFlightObstacles,
  interactables: targetInteractables,
  things: targetThings,
  pack: targetPack = null,
  preservedObjects = [],
  sharedMaterials = [],
  sharedTextures = [],
  compiledRealms: targetCompiledRealms = null,
  stage,
  publish,
  sync,
  markReady,
  unpublish,
  onTerminalRollbackError,
  lightPool: targetLightPool = null,
}) {
  const prevObstaclesLen = targetControls.obstacles.length;
  const prevControlProps = {};
  for (const k of EXTERIOR_CONTROL_KEYS) prevControlProps[k] = targetControls[k];
  const prevWildlifeLen = targetWildlife.length;
  const prevFlightObstaclesLen = targetFlightObstacles.length;
  const prevPackOnChange = targetPack ? targetPack.onChange : undefined;

  const rollback = createStagedMountRollback({
    scene: targetScene,
    interactables: targetInteractables,
    things: targetThings,
    preservedObjects,
    sharedMaterials,
    sharedTextures,
    compiledRealms: targetCompiledRealms,
    lightPool: targetLightPool,
    unpublish,
    trackShadowMaps: false,
    rollbackBeforeRegistries: () => {
      targetControls.obstacles.length = prevObstaclesLen;
      for (const k of EXTERIOR_CONTROL_KEYS) {
        if (prevControlProps[k] === undefined) delete targetControls[k];
        else targetControls[k] = prevControlProps[k];
      }
      targetWildlife.length = prevWildlifeLen;
      targetFlightObstacles.length = prevFlightObstaclesLen;
    },
    rollbackAfterThings: () => {
      if (targetPack) targetPack.onChange = prevPackOnChange;
    },
  });

  try {
    const staged = stage();
    publish(staged);
    sync?.(staged);
    markReady?.(staged);
    return staged;
  } catch (err) {
    try {
      rollback();
    } catch (rollbackErr) {
      const terminalErr = new Error(
        `Exterior systems failed to initialize cleanly and could not roll back. Reload Vibes to try again. (${rollbackErr?.message || rollbackErr})`,
        { cause: rollbackErr },
      );
      onTerminalRollbackError?.(terminalErr, err);
      throw terminalErr;
    }
    throw err;
  }
}

export async function runStagedSurfaceWorldMount({
  scene: targetScene,
  controls: targetControls = null,
  interactables: targetInteractables = null,
  things: targetThings = null,
  preservedObjects = [],
  sharedMaterials = [],
  sharedTextures = [],
  compiledRealms: targetCompiledRealms = null,
  lightPool: targetLightPool = null,
  renderer: targetRenderer = null,
  post: targetPost = null,
  toon: targetToon = null,
  stage,
  publish,
  sync,
  markReady,
  unpublish,
  onTerminalRollbackError,
}) {
  const prevAllowed = targetControls?.allowed ? [...targetControls.allowed] : null;
  const prevObstaclesLen = targetControls?.obstacles ? targetControls.obstacles.length : 0;
  const prevMesaTop = targetControls ? targetControls.mesaTop : undefined;
  const prevShadowMapEnabled = targetRenderer?.shadowMap?.enabled;
  const prevShadowMapType = targetRenderer?.shadowMap?.type;
  const prevFogColor = targetScene?.fog?.color?.clone?.() ?? null;
  const prevClearScene = targetPost?.clearScene?.clone?.() ?? null;
  const prevAtmoColor = targetPost?.uniforms?.uAtmoColor?.value?.clone?.() ?? null;
  const prevRimColor = targetToon?.uniforms?.uRimColor?.value?.clone?.() ?? null;

  const rollback = createStagedMountRollback({
    scene: targetScene,
    interactables: targetInteractables,
    things: targetThings,
    preservedObjects,
    sharedMaterials,
    sharedTextures,
    compiledRealms: targetCompiledRealms,
    lightPool: targetLightPool,
    unpublish,
    trackShadowMaps: true,
    rollbackBeforeRegistries: () => {
      if (targetControls?.allowed && prevAllowed) {
        targetControls.allowed.splice(0, targetControls.allowed.length, ...prevAllowed);
      }
      if (targetControls?.obstacles) {
        targetControls.obstacles.length = prevObstaclesLen;
        targetControls._obstacleIndex = null;
      }
      if (targetControls) {
        if (prevMesaTop === undefined) delete targetControls.mesaTop;
        else targetControls.mesaTop = prevMesaTop;
      }
    },
    rollbackAfterRegistries: () => {
      if (targetRenderer?.shadowMap) {
        if (prevShadowMapEnabled !== undefined) targetRenderer.shadowMap.enabled = prevShadowMapEnabled;
        if (prevShadowMapType !== undefined) targetRenderer.shadowMap.type = prevShadowMapType;
      }
      if (prevFogColor && targetScene?.fog?.color?.copy) targetScene.fog.color.copy(prevFogColor);
      if (prevClearScene && targetPost?.clearScene?.copy) targetPost.clearScene.copy(prevClearScene);
      if (prevAtmoColor && targetPost?.uniforms?.uAtmoColor?.value?.copy) {
        targetPost.uniforms.uAtmoColor.value.copy(prevAtmoColor);
      }
      if (prevRimColor && targetToon?.uniforms?.uRimColor?.value?.copy) {
        targetToon.uniforms.uRimColor.value.copy(prevRimColor);
      }
    },
  });

  try {
    const staged = await stage();
    if (!staged) {
      rollback();
      return null;
    }
    publish(staged);
    sync?.(staged);
    markReady?.(staged);
    return staged;
  } catch (err) {
    try {
      rollback();
    } catch (rollbackErr) {
      const terminalErr = new Error(
        `Surface world failed to initialize cleanly and could not roll back. Reload Vibes to try again. (${rollbackErr?.message || rollbackErr})`,
        { cause: rollbackErr },
      );
      onTerminalRollbackError?.(terminalErr, err);
      throw terminalErr;
    }
    throw err;
  }
}
