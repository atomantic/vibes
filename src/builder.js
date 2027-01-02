import * as THREE from 'three';
import { scheduleInkEdges } from './glbLoader.js';

// Merge plain (non-interleaved, non-morph) geometries into one fresh
// BufferGeometry. Always copies, so callers may dispose the inputs afterwards.
// Returns null when the inputs are empty or their layouts differ.
export function mergeGeometries(geometries) {
  if (!Array.isArray(geometries) || geometries.length === 0) return null;
  const first = geometries[0];
  const indexed = first.index !== null;
  const names = Object.keys(first.attributes);
  const counts = new Map();
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geometries) {
    if ((g.index !== null) !== indexed) {
      console.error('mergeGeometries: mixed indexed and non-indexed geometries');
      return null;
    }
    const keys = Object.keys(g.attributes);
    if (keys.length !== names.length) {
      console.error('mergeGeometries: attribute sets differ');
      return null;
    }
    for (const name of names) {
      const a = g.attributes[name];
      const b = first.attributes[name];
      if (!a || a.isInterleavedBufferAttribute || a.array.constructor !== b.array.constructor
        || a.itemSize !== b.itemSize || a.normalized !== b.normalized || a.gpuType !== b.gpuType) {
        console.error(`mergeGeometries: attribute "${name}" is incompatible`);
        return null;
      }
    }
    totalVerts += g.attributes.position.count;
    if (indexed) totalIndices += g.index.count;
    for (const name of names) counts.set(name, (counts.get(name) || 0) + g.attributes[name].array.length);
  }

  const merged = new THREE.BufferGeometry();
  if (indexed) {
    const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
    let at = 0;
    let vertexOffset = 0;
    for (const g of geometries) {
      const idx = g.index;
      for (let j = 0; j < idx.count; j++) indices[at++] = idx.getX(j) + vertexOffset;
      vertexOffset += g.attributes.position.count;
    }
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
  }
  for (const name of names) {
    const src = first.attributes[name];
    const out = new src.array.constructor(counts.get(name));
    let offset = 0;
    for (const g of geometries) {
      const arr = g.attributes[name].array;
      out.set(arr, offset);
      offset += arr.length;
    }
    const attr = new THREE.BufferAttribute(out, src.itemSize, src.normalized);
    if (src.gpuType !== undefined) attr.gpuType = src.gpuType;
    merged.setAttribute(name, attr);
  }
  return merged;
}

// Toon material factory. Every material shares one gradient map and one set of
// halftone uniforms so the UI can retune them all at once.
export class Toon {
  constructor({ stock = false } = {}) {
    this.stock = stock;
    this.materials = [];
    this.uniforms = {
      uHalftone: { value: 0.3 },
      uDotScale: { value: 7 },
      uSteps: { value: 3 },
      uRim: { value: 0.38 },
      uRimColor: { value: new THREE.Color(0xffe2b0) },
    };
    this.gradient = null;
    this.setSteps(3);
  }

  static makeGradient(n) {
    const data = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 1 : i / (n - 1);
      data[i] = Math.round(255 * (0.52 + 0.48 * Math.pow(t, 0.8)));
    }
    const tex = new THREE.DataTexture(data, n, 1, THREE.RedFormat, THREE.UnsignedByteType);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  setSteps(n) {
    if (this.gradient && this.uniforms.uSteps.value === n) return;
    const old = this.gradient;
    this.gradient = Toon.makeGradient(n);
    this.uniforms.uSteps.value = n;
    for (const m of this.materials) m.gradientMap = this.gradient;
    if (old) old.dispose();
  }

  make(params = {}) {
    const m = new THREE.MeshToonMaterial({
      gradientMap: this.gradient,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      ...params,
    });
    const u = this.uniforms;
    const stock = this.stock;
    m.onBeforeCompile = (shader) => {
      // Inject world-up Fresnel rim into outgoingLight BEFORE #include <fog_fragment>
      // so distance fog naturally veils far silhouettes and camera banking/pitching
      // never flips the top-lit rim onto undersides.
      if (!stock) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          /* glsl */ `
          {
            vec3 rimN = normalize(vNormal);
            vec3 rimV = normalize(vViewPosition);
            vec3 worldUpV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
            float rimFresnel = 1.0 - max(0.0, dot(rimN, rimV));
            float rimStep = smoothstep(0.64, 0.78, rimFresnel) * clamp(dot(rimN, worldUpV) * 0.5 + 0.55, 0.0, 1.0);
            outgoingLight += uRimColor * (rimStep * uRim * 0.36);
          }
          #include <opaque_fragment>
          `
        );
      }
      // The scene target's alpha channel is the glow mask the bloom pass reads.
      // Lit toon surfaces only glow by their emissive term; unlit materials keep
      // alpha 1 and bloom fully.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        /* glsl */ `#include <dithering_fragment>
        #ifdef OPAQUE
          gl_FragColor.a = clamp(dot(totalEmissiveRadiance, vec3(0.5)), 0.0, 1.0);
        #endif
        `
      );
      if (stock) return;
      shader.uniforms.uHalftone = u.uHalftone;
      shader.uniforms.uDotScale = u.uDotScale;
      shader.uniforms.uSteps = u.uSteps;
      shader.uniforms.uRim = u.uRim;
      shader.uniforms.uRimColor = u.uRimColor;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <gradientmap_pars_fragment>',
        /* glsl */ `
        uniform sampler2D gradientMap;
        uniform float uHalftone;
        uniform float uDotScale;
        uniform float uSteps;
        uniform float uRim;
        uniform vec3 uRimColor;
        float lilacHalftone(vec2 fragCoord, float cover) {
          if (cover <= 0.001) return 0.0;
          vec2 p = mat2(0.7071, -0.7071, 0.7071, 0.7071) * (fragCoord / uDotScale);
          vec2 c = fract(p) - 0.5;
          float d = length(c);
          float r = sqrt(cover) * 0.68;
          return 1.0 - smoothstep(r - 0.07, r + 0.07, d);
        }
        float moebiusHatch(vec2 fragCoord, float cover) {
          if (cover <= 0.001) return 0.0;
          float s1 = abs(fract((fragCoord.x + fragCoord.y) / (uDotScale * 0.85)) - 0.5);
          float s2 = abs(fract((fragCoord.x - fragCoord.y) / (uDotScale * 0.85)) - 0.5);
          float line = 1.0 - smoothstep(0.10, 0.22, min(s1, cover > 0.45 ? s2 : 1.0));
          return line * cover;
        }
        vec3 getGradientIrradiance(vec3 normal, vec3 lightDirection) {
          float dotNL = dot(normal, lightDirection);
          float t = clamp(dotNL * 0.5 + 0.5, 0.0, 0.999);
          float stepped = texture2D(gradientMap, vec2(t, 0.0)).r;
          float lower = texture2D(gradientMap, vec2(max(t - 1.0 / uSteps, 0.0), 0.0)).r;
          float band = fract(t * uSteps);
          float cover = (1.0 - smoothstep(0.0, 0.38, band)) * uHalftone;
          float dots = lilacHalftone(gl_FragCoord.xy, cover);
          float hatch = moebiusHatch(gl_FragCoord.xy, cover);
          float m = mix(dots, hatch, (1.0 - smoothstep(0.14, 0.38, t)) * 0.68);
          // Give turned planes cool reflected light and sunlit planes a
          // parchment tint, without tinting the emissive displays or sky.
          vec3 bounce = mix(vec3(0.76, 0.83, 1.03), vec3(1.06, 1.0, 0.91), smoothstep(0.26, 0.78, t));
          return bounce * mix(stepped, lower, m);
        }
        `
      );
    };
    m.customProgramCacheKey = () => (stock ? 'lilac-toon-stock' : 'lilac-toon');
    this.materials.push(m);
    // Material.clone() drops the shader hooks and the registration, so route
    // clones back through the toon so they keep the halftone, the glow mask
    // and follow setSteps().
    m.clone = () => {
      const c = this.make();
      THREE.MeshToonMaterial.prototype.copy.call(c, m);
      c.gradientMap = this.gradient;
      c.onBeforeCompile = m.onBeforeCompile;
      c.customProgramCacheKey = m.customProgramCacheKey;
      return c;
    };
    return m;
  }
}

// Keeps a material out of the bloom pass by leaving the glow mask (the scene
// target's alpha) untouched. Use it for unlit surfaces that are not light
// sources, such as painted decals and hazard stripes.
export function noGlow(material) {
  if (material.transparent) {
    material.blending = THREE.CustomBlending;
    material.blendEquation = THREE.AddEquation;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
  } else {
    const prev = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      prev?.call(material, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        '#include <dithering_fragment>\n gl_FragColor.a = 0.0;'
      );
    };
    material.customProgramCacheKey = () => 'lilac-noglow';
  }
  return material;
}

const ANGLE_EPS = 1e-5;
let unitBoxEdges = null;
const cylRingCache = new Map();
const unitConeCache = new Map();

function getUnitBoxEdges() {
  if (!unitBoxEdges) {
    const g = new THREE.BoxGeometry(1, 1, 1);
    unitBoxEdges = new THREE.EdgesGeometry(g, 24);
    g.dispose();
  }
  return unitBoxEdges;
}

function getCylRing(seg) {
  let ring = cylRingCache.get(seg);
  if (!ring) {
    const sin = new Float32Array(seg);
    const cos = new Float32Array(seg);
    for (let i = 0; i < seg; i++) {
      const theta = (i / seg) * Math.PI * 2;
      sin[i] = Math.sin(theta);
      cos[i] = Math.cos(theta);
    }
    ring = {
      seg,
      sin,
      cos,
      cosHalf: Math.cos(Math.PI / seg),
      cosStep: Math.cos((Math.PI * 2) / seg),
    };
    cylRingCache.set(seg, ring);
  }
  return ring;
}

function cylDihedralFlags(rTop, rBot, h, ring, open, angle) {
  if (!Number.isFinite(angle) || angle <= 0 || angle >= 180) return null;
  const thresholdDot = Math.cos(THREE.MathUtils.DEG2RAD * angle);
  if (thresholdDot >= 1 - ANGLE_EPS) return null;
  const slopeY = (rBot - rTop) * ring.cosHalf;
  const len = Math.hypot(h, slopeY);
  if (!(len > 0)) return null;
  const nr = h / len;
  const ny = slopeY / len;
  const dotSide = ny * ny + nr * nr * ring.cosStep;
  const dotTop = ny;
  const dotBot = -ny;
  if (Math.abs(dotSide - thresholdDot) < ANGLE_EPS) return null;
  if (!open && rTop > 0 && Math.abs(dotTop - thresholdDot) < ANGLE_EPS) return null;
  if (!open && rBot > 0 && Math.abs(dotBot - thresholdDot) < ANGLE_EPS) return null;
  return {
    includeSide: dotSide <= thresholdDot,
    includeTop: rTop > 0 && (open || dotTop <= thresholdDot),
    includeBot: rBot > 0 && (open || dotBot <= thresholdDot),
  };
}

function buildCylEdgesGeometry(ring, rTop, rBot, h, includeSide, includeTop, includeBot) {
  const { seg, sin, cos } = ring;
  const edgeCount = ((includeSide ? 1 : 0) + (includeTop ? 1 : 0) + (includeBot ? 1 : 0)) * seg;
  const pos = new Float32Array(edgeCount * 6);
  const yTop = h * 0.5;
  const yBot = -yTop;
  let o = 0;
  if (includeSide) {
    for (let i = 0; i < seg; i++) {
      const s = sin[i], c = cos[i];
      pos[o++] = rTop * s; pos[o++] = yTop; pos[o++] = rTop * c;
      pos[o++] = rBot * s; pos[o++] = yBot; pos[o++] = rBot * c;
    }
  }
  if (includeTop) {
    for (let i = 0; i < seg; i++) {
      const n = (i + 1) % seg;
      pos[o++] = rTop * sin[i]; pos[o++] = yTop; pos[o++] = rTop * cos[i];
      pos[o++] = rTop * sin[n]; pos[o++] = yTop; pos[o++] = rTop * cos[n];
    }
  }
  if (includeBot) {
    for (let i = 0; i < seg; i++) {
      const n = (i + 1) % seg;
      pos[o++] = rBot * sin[i]; pos[o++] = yBot; pos[o++] = rBot * cos[i];
      pos[o++] = rBot * sin[n]; pos[o++] = yBot; pos[o++] = rBot * cos[n];
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return g;
}

function cylEdges(rTop, rBot, h, seg, open, angle) {
  if (!Number.isInteger(seg) || seg < 3) return null;
  if (!(h > 0) || !(rTop >= 0) || !(rBot >= 0) || (rTop === 0 && rBot === 0)) return null;
  const ring = getCylRing(seg);
  const flags = cylDihedralFlags(rTop, rBot, h, ring, open, angle);
  if (!flags) return null;
  return buildCylEdgesGeometry(ring, rTop, rBot, h, flags.includeSide, flags.includeTop, flags.includeBot);
}

function getUnitCone(seg) {
  let entry = unitConeCache.get(seg);
  if (!entry) {
    const mesh = new THREE.ConeGeometry(1, 1, seg);
    const ring = getCylRing(seg);
    const edges = buildCylEdgesGeometry(ring, 0, 1, 1, true, false, true);
    entry = { mesh, edges, ring };
    unitConeCache.set(seg, entry);
  }
  return entry;
}

export function cloneUnitCone(r, h, seg, { ink = true, angle = 24, open = false } = {}) {
  const validUnit = Number.isInteger(seg) && seg >= 3 && r > 0 && h > 0 && !open;
  if (!validUnit) {
    const geometry = new THREE.ConeGeometry(r, h, seg, 1, open);
    const edges = ink ? cylEdges(0, r, h, seg, open, angle) : null;
    return { geometry, edges };
  }
  const unit = getUnitCone(seg);
  const geometry = unit.mesh.clone();
  geometry.scale(r, h, r);
  let edges = null;
  if (ink) {
    const flags = cylDihedralFlags(0, r, h, unit.ring, false, angle);
    if (flags) {
      if (flags.includeSide && flags.includeBot) {
        edges = unit.edges.clone();
        edges.scale(r, h, r);
      } else {
        edges = buildCylEdgesGeometry(unit.ring, 0, r, h, flags.includeSide, false, flags.includeBot);
      }
    }
  }
  return { geometry, edges };
}

function isSimilarityMatrix(matrix) {
  if (!matrix) return true;
  const e = matrix.elements;
  const ax = e[0], ay = e[1], az = e[2];
  const bx = e[4], by = e[5], bz = e[6];
  const cx = e[8], cy = e[9], cz = e[10];
  const la = ax * ax + ay * ay + az * az;
  const lb = bx * bx + by * by + bz * bz;
  const lc = cx * cx + cy * cy + cz * cz;
  if (!(la > 1e-12)) return false;
  const tol = la * 1e-4;
  if (Math.abs(la - lb) > tol || Math.abs(la - lc) > tol) return false;
  if (Math.abs(ax * bx + ay * by + az * bz) > tol) return false;
  if (Math.abs(ax * cx + ay * cy + az * cz) > tol) return false;
  if (Math.abs(bx * cx + by * cy + bz * cz) > tol) return false;
  return true;
}

function applyPrimitiveTransforms(g, x, y, z, opts) {
  if (opts.rotX) g.rotateX(opts.rotX);
  if (opts.rotZ) g.rotateZ(opts.rotZ);
  if (opts.rotY) g.rotateY(opts.rotY);
  g.translate(x, y, z);
  if (opts.matrix) g.applyMatrix4(opts.matrix);
}

// Collects geometry per material and merges it into a handful of draw calls,
// plus one merged LineSegments of ink edges.
export class Builder {
  constructor({ inkColor = 0x241c2e, asyncInk = false, inkBudgetMs = 4 } = {}) {
    this.groups = new Map();
    this.ink = [];
    this.inkTasks = [];
    this.keepGeos = null;
    this.inkColor = inkColor;
    this.asyncInk = asyncInk;
    this.inkBudgetMs = inkBudgetMs;
  }

  // Pass `track: []` to learn where the geometry lands in the merged buffers:
  // finish() pushes one { attr, start, count } per position buffer it joins.
  add(geometry, material, { ink = true, angle = 24, track = null, edges = null } = {}) {
    // indexed and non-indexed geometry cannot be merged together, so keep two lists per material
    const key = geometry.index ? material : this._flatKey(material);
    if (!this.groups.has(key)) this.groups.set(key, []);
    this.groups.get(key).push(geometry);
    if (this.asyncInk && ink && !edges && !track) {
      if (!this.keepGeos) this.keepGeos = new Set();
      this.keepGeos.add(geometry);
      this.inkTasks.push({ geo: geometry, inkAngle: angle, disposeGeo: true });
      return;
    }
    const inkEdges = ink ? (edges || new THREE.EdgesGeometry(geometry, angle)) : null;
    if (inkEdges) this.ink.push(inkEdges);
    if (track) {
      geometry.userData = { ...geometry.userData, track };
      if (inkEdges) inkEdges.userData = { ...inkEdges.userData, track };
    }
  }

  static _report(list, attr) {
    let start = 0;
    for (const g of list) {
      const count = g.attributes.position.count;
      g.userData.track?.push({ attr, start, count });
      start += count;
    }
  }

  _flatKey(material) {
    if (!this.flatKeys) this.flatKeys = new Map();
    if (!this.flatKeys.has(material)) this.flatKeys.set(material, { material, flat: true });
    return this.flatKeys.get(material);
  }

  box(w, h, d, material, x, y, z, opts = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    applyPrimitiveTransforms(g, x, y, z, opts);
    let addOpts = opts;
    if (opts.ink !== false && !opts.edges) {
      const angle = opts.angle ?? 24;
      if (w > 0 && h > 0 && d > 0 && Number.isFinite(angle) && angle > 0 && angle < 90 && isSimilarityMatrix(opts.matrix)) {
        const edges = getUnitBoxEdges().clone();
        edges.scale(w, h, d);
        applyPrimitiveTransforms(edges, x, y, z, opts);
        addOpts = { ...opts, edges };
      }
    }
    this.add(g, material, addOpts);
    return g;
  }

  cyl(rTop, rBot, h, seg, material, x, y, z, opts = {}) {
    const open = !!opts.open;
    const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
    applyPrimitiveTransforms(g, x, y, z, opts);
    const addOpts = { angle: 40, ...opts };
    if (addOpts.ink !== false && !addOpts.edges && isSimilarityMatrix(opts.matrix)) {
      const edges = cylEdges(rTop, rBot, h, seg, open, addOpts.angle);
      if (edges) {
        applyPrimitiveTransforms(edges, x, y, z, opts);
        addOpts.edges = edges;
      }
    }
    this.add(g, material, addOpts);
    return g;
  }

  cone(r, h, seg, material, x, y, z, opts = {}) {
    const open = !!opts.open;
    const wantEdges = opts.ink !== false && !opts.edges && isSimilarityMatrix(opts.matrix);
    const { geometry: g, edges } = cloneUnitCone(r, h, seg, {
      ink: wantEdges,
      angle: opts.angle ?? 24,
      open,
    });
    applyPrimitiveTransforms(g, x, y, z, opts);
    let addOpts = opts;
    if (edges) {
      applyPrimitiveTransforms(edges, x, y, z, opts);
      addOpts = { ...opts, edges };
    }
    this.add(g, material, addOpts);
    return g;
  }

  plane(w, h, material, x, y, z, opts = {}) {
    const g = new THREE.PlaneGeometry(w, h);
    if (opts.rotX) g.rotateX(opts.rotX);
    if (opts.rotY) g.rotateY(opts.rotY);
    g.translate(x, y, z);
    if (opts.matrix) g.applyMatrix4(opts.matrix);
    this.add(g, material, { ink: false, ...opts });
    return g;
  }

  // Merged meshes and their ink keep frustum culling on by default: a merged
  // group's bounding sphere spans all of its parts, so this only skips a
  // group that is wholly out of view (e.g. the station behind the player).
  // Pass { frustumCulled: false } for geometry displaced in a vertex shader.
  finish(parent, { layer = 0, frustumCulled = true } = {}) {
    const group = new THREE.Group();
    const keepGeos = this.keepGeos;
    for (const [key, list] of this.groups) {
      const material = key.flat ? key.material : key;
      const merged = mergeGeometries(list);
      if (!merged) {
        // Mismatched attribute sets make the whole group vanish silently —
        // always surface it, or a missing surface is indistinguishable from
        // a far-away one.
        console.warn(`Builder: could not merge ${list.length} geometry(ies) for "${material?.name || 'unnamed material'}" — group dropped`);
        for (const g of list) {
          if (!keepGeos?.has(g)) g.dispose();
        }
        continue;
      }
      Builder._report(list, merged.attributes.position);
      const mesh = new THREE.Mesh(merged, material);
      merged.computeBoundingSphere();
      mesh.layers.set(layer);
      mesh.frustumCulled = frustumCulled;
      group.add(mesh);
      for (const g of list) {
        if (!keepGeos?.has(g)) g.dispose();
      }
    }
    if (this.ink.length) {
      const merged = mergeGeometries(this.ink);
      if (!merged) {
        console.warn(`Builder: could not merge ${this.ink.length} ink edge set(s) — ink skipped`);
        for (const g of this.ink) g.dispose();
      } else {
        Builder._report(this.ink, merged.attributes.position);
        const lines = new THREE.LineSegments(merged, new THREE.LineBasicMaterial({ color: this.inkColor }));
        merged.computeBoundingSphere();
        lines.layers.set(1); // excluded from the normal/depth pass
        lines.frustumCulled = frustumCulled;
        group.add(lines);
        for (const g of this.ink) g.dispose();
      }
    }
    const inkTasks = this.inkTasks;
    if (inkTasks.length) {
      const lastForGeo = new Map();
      for (const task of inkTasks) {
        task.disposeGeo = false;
        lastForGeo.set(task.geo, task);
      }
      for (const task of lastForGeo.values()) task.disposeGeo = true;
      const inkColor = this.inkColor;
      const lines = [];
      const MERGE_CHUNK = 16;
      let mergeOut = null;
      let mergeIdx = 0;
      let mergeOffset = 0;
      const attachMerged = (merged) => {
        merged.computeBoundingSphere();
        const segs = new THREE.LineSegments(merged, new THREE.LineBasicMaterial({ color: inkColor }));
        segs.layers.set(1); // excluded from the normal/depth pass
        segs.frustumCulled = frustumCulled;
        group.add(segs);
      };
      group.userData.inkReady = scheduleInkEdges(inkTasks, {
        budgetMs: this.inkBudgetMs,
        onEdge: (edges) => lines.push(edges),
        finalize: () => {
          if (!lines.length) return false;
          if (!mergeOut) {
            let totalFloats = 0;
            let plainPosOnly = true;
            for (const g of lines) {
              const pos = g.attributes.position;
              if (g.index !== null || !pos || !(pos.array instanceof Float32Array)
                || pos.itemSize !== 3 || pos.normalized || Object.keys(g.attributes).length !== 1) {
                plainPosOnly = false;
                break;
              }
              totalFloats += pos.array.length;
            }
            if (!plainPosOnly) {
              const merged = mergeGeometries(lines);
              for (const g of lines) g.dispose();
              lines.length = 0;
              if (!merged) {
                console.warn('Builder: could not merge async ink edge set(s) — ink skipped');
                return false;
              }
              attachMerged(merged);
              return false;
            }
            mergeOut = new Float32Array(totalFloats);
          }
          const end = Math.min(mergeIdx + MERGE_CHUNK, lines.length);
          while (mergeIdx < end) {
            const g = lines[mergeIdx];
            lines[mergeIdx] = null;
            mergeIdx++;
            const arr = g.attributes.position.array;
            mergeOut.set(arr, mergeOffset);
            mergeOffset += arr.length;
            g.dispose();
          }
          if (mergeIdx < lines.length) return true;
          lines.length = 0;
          const merged = new THREE.BufferGeometry();
          merged.setAttribute('position', new THREE.BufferAttribute(mergeOut, 3));
          mergeOut = null;
          attachMerged(merged);
          return false;
        },
      }).catch((err) => {
        console.warn('Optional builder ink unavailable; keeping solid mesh:', err);
      }).finally(() => {
        for (const g of lines) g?.dispose();
        lines.length = 0;
      });
    } else if (this.asyncInk) {
      group.userData.inkReady = Promise.resolve();
    }
    this.groups.clear();
    this.ink.length = 0;
    this.inkTasks = [];
    this.keepGeos = null;
    parent.add(group);
    return group;
  }
}
