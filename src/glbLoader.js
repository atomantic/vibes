// Lightweight, zero-dependency glTF 2.0 binary (.glb) loader for Three.js.
// Parses standard GLB v2 JSON + BIN chunks into named THREE.Group parts,
// preserving smooth normals, UVs, multi-material primitives, and mapping
// semantic material names to SoliStation's cel-shaded toon / emissive mats.
import * as THREE from 'three';

const MAGIC_GLTF = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN  = 0x004e4942; // 'BIN\0'

const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMP_ARRAY = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};

function readAccessor(gltf, bin, accessorIndex) {
  const acc = gltf.accessors[accessorIndex];
  const bv = gltf.bufferViews[acc.bufferView];
  const Ctor = COMP_ARRAY[acc.componentType];
  if (!Ctor) throw new Error(`Unsupported glTF componentType ${acc.componentType}`);
  const itemSize = TYPE_SIZE[acc.type] || 1;
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || 0;
  const elemBytes = Ctor.BYTES_PER_ELEMENT;
  let array;
  if (!stride || stride === itemSize * elemBytes) {
    array = new Ctor(bin.buffer, bin.byteOffset + byteOffset, acc.count * itemSize);
    // Copy into standalone typed array so BufferAttribute stays decoupled from the GLB buffer
    array = new Ctor(array);
  } else {
    array = new Ctor(acc.count * itemSize);
    const dv = new DataView(bin.buffer, bin.byteOffset);
    for (let i = 0; i < acc.count; i++) {
      const base = byteOffset + i * stride;
      for (let k = 0; k < itemSize; k++) {
        const off = base + k * elemBytes;
        if (Ctor === Float32Array) array[i * itemSize + k] = dv.getFloat32(off, true);
        else if (Ctor === Uint32Array) array[i * itemSize + k] = dv.getUint32(off, true);
        else if (Ctor === Uint16Array) array[i * itemSize + k] = dv.getUint16(off, true);
        else if (Ctor === Uint8Array) array[i * itemSize + k] = dv.getUint8(off);
        else if (Ctor === Int16Array) array[i * itemSize + k] = dv.getInt16(off, true);
        else array[i * itemSize + k] = dv.getInt8(off);
      }
    }
  }
  return { array, itemSize, normalized: Boolean(acc.normalized) };
}

const nextSlice = (fn) => {
  if (typeof requestAnimationFrame === 'function' && (typeof document === 'undefined' || !document.hidden)) {
    requestAnimationFrame(fn);
  } else {
    setTimeout(fn, 0);
  }
};

const inkQueue = [];
let inkPumpScheduled = false;

function pumpInkQueue() {
  const frameStart = performance.now();
  let frameBudget = Infinity;
  let didWork = false;

  while (inkQueue.length) {
    const job = inkQueue[0];
    frameBudget = Math.min(frameBudget, job.budgetMs);
    if (didWork && performance.now() - frameStart >= frameBudget) {
      nextSlice(pumpInkQueue);
      return;
    }

    inkQueue.shift();
    let more = false;
    try {
      more = Boolean(job.step());
    } catch (err) {
      job.reject(err);
      didWork = true;
      if (inkQueue.length && performance.now() - frameStart >= frameBudget) {
        nextSlice(pumpInkQueue);
        return;
      }
      continue;
    }

    didWork = true;
    if (more) {
      inkQueue.push(job);
    } else {
      job.resolve();
    }

    if (inkQueue.length && performance.now() - frameStart >= frameBudget) {
      nextSlice(pumpInkQueue);
      return;
    }
  }

  inkPumpScheduled = false;
}

function enqueueInkJob(step, budgetMs) {
  const budget = Number.isFinite(budgetMs) ? Math.max(0, budgetMs) : 4;
  return new Promise((resolve, reject) => {
    inkQueue.push({ step, budgetMs: budget, resolve, reject });
    if (!inkPumpScheduled) {
      inkPumpScheduled = true;
      nextSlice(pumpInkQueue);
    }
  });
}

/**
 * Incrementally build THREE.EdgesGeometry line segments within a shared per-frame CPU budget.
 * All concurrent callers share one fair round-robin queue, one rAF/timeout pump, and one frame deadline.
 * Each task is { target, geo, inkMaterial, inkAngle, layer?, matrix?, disposeGeo? }.
 * Optional `finalize()` runs inside the same shared budget after all tasks complete;
 * returning `true` yields back to the pump for multi-step/chunked finalization.
 */
export function scheduleInkEdges(tasks, { budgetMs = 4, onEdge = null, finalize = null } = {}) {
  if (!tasks.length && !finalize) return Promise.resolve();
  let idx = 0;
  let warned = false;
  return enqueueInkJob(() => {
    if (idx < tasks.length) {
      const task = tasks[idx++];
      let edges = null;
      try {
        try { edges = new THREE.EdgesGeometry(task.geo, task.inkAngle); }
        finally { if (task.disposeGeo) task.geo.dispose(); }
        if (edges.attributes.position.count > 0) {
          if (task.matrix) edges.applyMatrix4(task.matrix);
          if (onEdge) {
            onEdge(edges, task);
          } else {
            const lines = new THREE.LineSegments(edges, task.inkMaterial);
            if (task.layer !== undefined) lines.layers.set(task.layer);
            task.target.add(lines);
          }
          edges = null; // ownership transferred to the renderer/collector
        }
      } catch (err) {
        // A failed optional contour in an rAF callback must not leave the
        // enclosing promise pending or stop the scene. Keep the solid model.
        if (!warned) { warned = true; console.warn('Optional GLB ink unavailable:', err); }
      } finally {
        edges?.dispose();
      }
      return idx < tasks.length || Boolean(finalize);
    }
    return finalize ? Boolean(finalize()) : false;
  }, budgetMs);
}

/**
 * Parse a GLB ArrayBuffer into a map of named THREE.Group parts.
 * @param {ArrayBuffer} buffer
 * @param {{ materialMap?: (matName: string, pbr: object) => { material: THREE.Material, layer?: number, ink?: boolean }, inkMaterial?: THREE.Material, inkAngle?: number, syncInk?: boolean, inkBudgetMs?: number }} [opts]
 * @returns {{ parts: Record<string, THREE.Group>, root: THREE.Group, partNames: string[], inkReady: Promise<void> }}
 */
export function parseGLB(buffer, { materialMap = null, inkMaterial = null, inkAngle = 44, syncInk = false, inkBudgetMs = 4 } = {}) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== MAGIC_GLTF) {
    throw new Error('Invalid GLB header');
  }
  let offset = 12;
  let gltf = null;
  let bin = null;
  const totalLen = view.getUint32(8, true);
  while (offset + 8 <= totalLen) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (chunkType === CHUNK_JSON) {
      const text = new TextDecoder('utf-8').decode(new Uint8Array(buffer, start, chunkLen));
      gltf = JSON.parse(text);
    } else if (chunkType === CHUNK_BIN) {
      bin = new Uint8Array(buffer, start, chunkLen);
    }
    offset = start + chunkLen;
  }
  if (!gltf || !bin) throw new Error('GLB missing JSON or BIN chunk');

  const materials = (gltf.materials || []).map((m) => {
    const name = m.name || '';
    const pbr = m.pbrMetallicRoughness || {};
    if (materialMap) return materialMap(name, pbr, m);
    const col = pbr.baseColorFactor || [0.85, 0.85, 0.9, 1];
    return {
      material: new THREE.MeshStandardMaterial({
        color: new THREE.Color(col[0], col[1], col[2]),
        roughness: pbr.roughnessFactor ?? 0.5,
        metalness: pbr.metallicFactor ?? 0.1,
      }),
      layer: 0,
      ink: true,
    };
  });

  const parts = {};
  const root = new THREE.Group();
  const nodes = gltf.nodes || [];
  const inkTasks = [];

  for (const node of nodes) {
    if (node.mesh === undefined) continue;
    const meshDef = gltf.meshes[node.mesh];
    const grp = new THREE.Group();
    grp.name = node.name || meshDef.name || `part_${node.mesh}`;
    if (node.translation) grp.position.set(...node.translation);
    if (node.rotation) grp.quaternion.set(...node.rotation);
    if (node.scale) grp.scale.set(...node.scale);

    for (const prim of meshDef.primitives || []) {
      const geo = new THREE.BufferGeometry();
      if (prim.attributes.POSITION !== undefined) {
        const pos = readAccessor(gltf, bin, prim.attributes.POSITION);
        geo.setAttribute('position', new THREE.BufferAttribute(pos.array, pos.itemSize, pos.normalized));
      }
      if (prim.attributes.NORMAL !== undefined) {
        const nrm = readAccessor(gltf, bin, prim.attributes.NORMAL);
        geo.setAttribute('normal', new THREE.BufferAttribute(nrm.array, nrm.itemSize, nrm.normalized));
      }
      if (prim.attributes.TEXCOORD_0 !== undefined) {
        const uv = readAccessor(gltf, bin, prim.attributes.TEXCOORD_0);
        geo.setAttribute('uv', new THREE.BufferAttribute(uv.array, uv.itemSize, uv.normalized));
      }
      if (prim.indices !== undefined) {
        const idx = readAccessor(gltf, bin, prim.indices);
        geo.setIndex(new THREE.BufferAttribute(idx.array, 1));
      }
      if (!geo.attributes.normal) geo.computeVertexNormals();

      const slot = materials[prim.material ?? 0] || { material: new THREE.MeshBasicMaterial({ color: 0xcccccc }), layer: 0, ink: true };
      const mesh = new THREE.Mesh(geo, slot.material);
      mesh.castShadow = slot.layer !== 1;
      if (slot.layer === 1) mesh.layers.set(1);
      grp.add(mesh);

      // Subtle architectural ink contours matching SoliStation's hand-drawn comic/cel style
      if (inkMaterial && slot.ink !== false && slot.layer !== 1) {
        if (syncInk) {
          const edges = new THREE.EdgesGeometry(geo, inkAngle);
          if (edges.attributes.position.count > 0) {
            const lines = new THREE.LineSegments(edges, inkMaterial);
            grp.add(lines);
          } else {
            edges.dispose();
          }
        } else {
          inkTasks.push({ target: grp, geo, inkMaterial, inkAngle });
        }
      }
    }

    parts[grp.name] = grp;
    root.add(grp);
  }

  const inkReady = inkTasks.length ? scheduleInkEdges(inkTasks, { budgetMs: inkBudgetMs }) : Promise.resolve();
  return { parts, root, partNames: Object.keys(parts), inkReady };
}

const pendingBuffers = new Map();

export async function loadGLB(url, opts = {}) {
  let bufPromise = pendingBuffers.get(url);
  if (!bufPromise) {
    bufPromise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch GLB ${url}: ${res.status}`);
        return res.arrayBuffer();
      })
      .finally(() => pendingBuffers.delete(url));
    pendingBuffers.set(url, bufPromise);
  }
  const buf = await bufPromise;
  return parseGLB(buf, opts);
}
