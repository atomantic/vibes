// No Man's Sky style live 3D holographic Build Mode (deferred exterior module).
// Projects a snapping holographic ghost onto Serath terrain & existing decks
// with zero modal obstruction. Supports keyboard, mouse, gamepad & touch.
import * as THREE from 'three';
import {
  getTechTemplate, registerTechTemplateOwner, releaseTechTemplateOwner,
  TECH_RECIPES, POWER_RANGE, POWERED_KINDS, hotspotMultiplier,
} from './baseBuild.js';

export const BUILD_ORDER = [
  'foundation', 'wall', 'door', 'ramp', 'roof', 'hab',
  'turret', 'reactor', 'relay', 'silo', 'teleporter', 'pad', 'geobay', 'scanner',
  'pylon', 'miner', 'jumppad', 'beacon',
];

const COL_OK = new THREE.Color(0x7ef6ff);
const COL_BAD = new THREE.Color(0xff5468);

export class BuildMode {
  constructor(scene, baseBuild, { ground = () => 0, onEvent = null } = {}) {
    this.scene = scene;
    this.baseBuild = baseBuild;
    this.ground = ground;
    this.onEvent = onEvent;

    this.active = false;
    this.kind = BUILD_ORDER[0];
    this.yaw = 0;
    this.snapped = false;
    this.valid = false;
    this.affordable = false;
    this.powerLinks = 0;
    this.hotspotPct = 100;
    this.targetPos = new THREE.Vector3();
    this.aimedItem = null;

    this.ghostMat = new THREE.MeshBasicMaterial({
      color: COL_OK.clone(),
      transparent: true,
      opacity: 0.42,
      wireframe: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ghostWireMat = new THREE.MeshBasicMaterial({
      color: COL_OK.clone(),
      transparent: true,
      opacity: 0.72,
      wireframe: true,
      depthWrite: false,
    });
    this.group = new THREE.Group();
    this.group.visible = false;
    this._ghosts = new Map();
    this._disposed = false;
    // Live holographic power-conduit preview lines showing 28m links before placement
    const previewGeo = new THREE.BufferGeometry();
    previewGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 6), 3));
    previewGeo.setDrawRange(0, 0);
    this.previewLinks = new THREE.LineSegments(
      previewGeo,
      new THREE.LineBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.72, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.previewLinks.layers.set(1);
    this.previewLinks.frustumCulled = false;
    this.group.add(this.previewLinks);
    registerTechTemplateOwner(this);
    scene?.add(this.group);

    this._fwd = new THREE.Vector3();
    this._probe = new THREE.Vector3();
  }

  // Read live: a place or scrap can change the count between updates.
  get atCap() {
    return (this.baseBuild?.items.length ?? 0) >= (this.baseBuild?.maxItems ?? 48);
  }

  _getGhost(kind) {
    if (this._ghosts.has(kind)) return this._ghosts.get(kind);
    const tpl = getTechTemplate(kind);
    const group = new THREE.Group();
    for (const part of tpl.staticParts) {
      const m = new THREE.Mesh(part.geometry, part.ghostWire ? this.ghostWireMat : this.ghostMat);
      m.layers.set(1);
      m.frustumCulled = false;
      group.add(m);
    }
    for (const part of tpl.animParts) {
      const m = new THREE.Mesh(part.geometry, part.ghostWire ? this.ghostWireMat : this.ghostMat);
      m.position.set(part.pos[0], part.pos[1], part.pos[2]);
      m.rotation.set(part.rot[0], part.rot[1], part.rot[2]);
      m.scale.set(part.scale[0], part.scale[1], part.scale[2]);
      m.layers.set(1);
      m.frustumCulled = false;
      group.add(m);
    }
    this._ghosts.set(kind, group);
    this.group.add(group);
    return group;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.active = false;
    this.aimedItem = null;
    for (const ghost of this._ghosts.values()) this.group.remove(ghost);
    this._ghosts.clear();
    this.ghostMat.dispose();
    this.ghostWireMat.dispose();
    if (this.previewLinks) {
      this.group.remove(this.previewLinks);
      this.previewLinks.geometry.dispose();
      this.previewLinks.material.dispose();
      this.previewLinks = null;
    }
    this.group.parent?.remove(this.group);
    releaseTechTemplateOwner(this);
  }

  toggle(force) {
    const next = force === undefined ? !this.active : Boolean(force);
    if (next === this.active) return this.active;
    this.active = next;
    this.group.visible = next;
    if (next) this._syncGhostVisibility();
    this.onEvent?.('toggle', { active: next, kind: this.kind });
    return this.active;
  }

  select(kind) {
    if (!TECH_RECIPES[kind]) return false;
    this.kind = kind;
    this._syncGhostVisibility();
    this.onEvent?.('select', { kind });
    return true;
  }

  cycle(dir = 1) {
    const idx = BUILD_ORDER.indexOf(this.kind);
    const next = BUILD_ORDER[(idx + dir + BUILD_ORDER.length) % BUILD_ORDER.length];
    return this.select(next);
  }

  rotate(step = Math.PI / 4) {
    this.yaw = (this.yaw + step) % (Math.PI * 2);
    this.onEvent?.('rotate', { yaw: this.yaw });
  }

  _syncGhostVisibility() {
    for (const [k, m] of this._ghosts.entries()) m.visible = this.active && k === this.kind;
    if (this.active) this._getGhost(this.kind).visible = true;
  }

  // Compute snapped world placement from camera gaze.
  _solveSnap(rawX, rawZ) {
    const items = this.baseBuild?.items || [];
    const foundations = items.filter((i) => i.kind === 'foundation');
    const walls = items.filter((i) => i.kind === 'wall' || i.kind === 'door');
    const recipe = TECH_RECIPES[this.kind];
    const snap = recipe?.snap || 'center';
    let x = rawX;
    let z = rawZ;
    let y = this.ground(x, z);
    let yaw = this.yaw;
    let snapped = false;

    if (snap === 'grid' && foundations.length) {
      let bestDist = 2.6;
      for (const f of foundations) {
        const fy = f.yaw || 0;
        const c = Math.cos(fy), s = Math.sin(fy);
        for (const [ox, oz] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
          const sx = f.pos.x + ox * c - oz * s;
          const sz = f.pos.z + ox * s + oz * c;
          const d = Math.hypot(rawX - sx, rawZ - sz);
          if (d < bestDist) {
            bestDist = d;
            x = sx;
            z = sz;
            y = f.pos.y;
            yaw = fy;
            snapped = true;
          }
        }
      }
    } else if (snap === 'edge') {
      let bestDist = 2.4;
      for (const f of foundations) {
        const fy = f.yaw || 0;
        const c = Math.cos(fy), s = Math.sin(fy);
        for (const [ox, oz, edgeYaw] of [
          [0, 2, fy],
          [0, -2, fy + Math.PI],
          [2, 0, fy + Math.PI * 0.5],
          [-2, 0, fy - Math.PI * 0.5],
        ]) {
          const sx = f.pos.x + ox * c - oz * s;
          const sz = f.pos.z + ox * s + oz * c;
          const d = Math.hypot(rawX - sx, rawZ - sz);
          if (d < bestDist) {
            bestDist = d;
            x = sx;
            z = sz;
            y = (this.kind === 'wall' || this.kind === 'door') ? f.pos.y + 1.4 : f.pos.y;
            yaw = edgeYaw;
            snapped = true;
          }
        }
      }
      // Wall/door-to-wall side snapping & multi-story wall stacking
      if ((this.kind === 'wall' || this.kind === 'door') && walls.length) {
        for (const w of walls) {
          const wy = w.yaw || 0;
          const c = Math.cos(wy), s = Math.sin(wy);
          const offsets = this.kind === 'door' ? [[4, 0, 0], [-4, 0, 0]] : [[4, 0, 0], [-4, 0, 0], [0, 0, 3.2]];
          for (const [ox, oz, dy] of offsets) {
            const sx = w.pos.x + ox * c - oz * s;
            const sz = w.pos.z + ox * s + oz * c;
            const d = Math.hypot(rawX - sx, rawZ - sz);
            if (d < bestDist) {
              bestDist = d;
              x = sx;
              z = sz;
              y = w.pos.y + dy;
              yaw = wy;
              snapped = true;
            }
          }
        }
      }
    } else if (snap === 'roof') {
      let bestDist = 2.8;
      for (const f of foundations) {
        const d = Math.hypot(rawX - f.pos.x, rawZ - f.pos.z);
        if (d < bestDist) {
          bestDist = d;
          x = f.pos.x;
          z = f.pos.z;
          y = f.pos.y + 1.6;
          yaw = f.yaw || 0;
          snapped = true;
        }
      }
      // Snap roof panels cleanly onto standalone wall runs when no foundation is closer
      if (walls.length) {
        for (const w of walls) {
          const wy = w.yaw || 0;
          const c = Math.cos(wy), s = Math.sin(wy);
          for (const side of [-2, 2]) {
            const sx = w.pos.x - side * s;
            const sz = w.pos.z + side * c;
            const d = Math.hypot(rawX - sx, rawZ - sz);
            if (d < bestDist) {
              bestDist = d;
              x = sx;
              z = sz;
              y = w.pos.y + 0.15;
              yaw = wy;
              snapped = true;
            }
          }
        }
      }
    } else if (snap === 'center' && foundations.length) {
      let bestDist = 2.4;
      for (const f of foundations) {
        const d = Math.hypot(rawX - f.pos.x, rawZ - f.pos.z);
        if (d < bestDist) {
          bestDist = d;
          x = f.pos.x;
          z = f.pos.z;
          y = f.pos.y + 1.6;
          snapped = true;
        }
      }
    }

    return { x, y, z, yaw, snapped };
  }

  _findAimedItem(camera) {
    const items = this.baseBuild?.items || [];
    if (!items.length || !camera) return null;
    camera.getWorldDirection(this._fwd);
    let best = null, bestD = 16;
    for (const item of items) {
      this._probe.subVectors(item.pos, camera.position);
      this._probe.y += 1.0;
      const along = this._probe.dot(this._fwd);
      if (along < 1.2 || along > bestD) continue;
      const perpSq = Math.max(0, this._probe.lengthSq() - along * along);
      if (perpSq <= 2.4 * 2.4) {
        bestD = along;
        best = item;
      }
    }
    return best;
  }

  _updatePowerPreview() {
    this.powerLinks = 0;
    if (!this.previewLinks) return;
    const items = this.baseBuild?.items || [];
    const isReactor = this.kind === 'reactor';
    const isRelay = this.kind === 'relay';
    const needsPower = POWERED_KINDS.has(this.kind);
    if (!isReactor && !isRelay && !needsPower) {
      this.previewLinks.geometry.setDrawRange(0, 0);
      return;
    }
    const attr = this.previewLinks.geometry.attributes.position;
    const maxSegs = Math.floor(attr.count / 2);
    let segs = 0;
    const gy = this.targetPos.y + (isReactor ? 2.65 : isRelay ? 3.5 : 1.6);
    for (const item of items) {
      const connects = isReactor
        ? (POWERED_KINDS.has(item.kind) || item.kind === 'relay' || item.kind === 'reactor')
        : isRelay
          ? (item.kind === 'reactor' || item.kind === 'relay' || POWERED_KINDS.has(item.kind))
          : (item.kind === 'reactor' || (item.kind === 'relay' && item.powered));
      if (!connects) continue;
      if (this.targetPos.distanceTo(item.pos) > POWER_RANGE) continue;
      this.powerLinks++;
      if (segs < maxSegs) {
        const o = segs * 2;
        const iy = item.pos.y + (item.kind === 'reactor' ? 2.65 : item.kind === 'relay' ? 3.5 : 1.6);
        attr.setXYZ(o, this.targetPos.x, gy, this.targetPos.z);
        attr.setXYZ(o + 1, item.pos.x, iy, item.pos.z);
        segs++;
      }
    }
    this.previewLinks.geometry.setDrawRange(0, segs * 2);
    attr.needsUpdate = true;
  }

  update(dt, t, { camera = null, controls = null, pack = null, deposits = null, geysers = null } = {}) {
    this.group.visible = this.active;
    if (!this.active || !camera) return;

    camera.getWorldDirection(this._fwd);
    const flatLen = Math.hypot(this._fwd.x, this._fwd.z) || 1;
    const reach = Math.max(5, Math.min(20, 9.5 + (this._fwd.y * 8)));
    const rawX = camera.position.x + (this._fwd.x / flatLen) * reach;
    const rawZ = camera.position.z + (this._fwd.z / flatLen) * reach;

    const solved = this._solveSnap(rawX, rawZ);
    this.targetPos.set(solved.x, solved.y, solved.z);
    this.snapped = solved.snapped;
    this._solvedYaw = solved.yaw;
    this._updatePowerPreview();
    this.hotspotPct = this.kind === 'miner'
      ? Math.round(hotspotMultiplier(this.targetPos, { deposits, geysers }) * 100)
      : 100;

    this.aimedItem = this._findAimedItem(camera);
    this.affordable = this.baseBuild ? this.baseBuild.canAfford(this.kind, pack) : false;
    const clearDist = controls ? Math.hypot(rawX - controls.pos.x, rawZ - controls.pos.z) >= 1.5 : true;
    this.valid = Boolean(this.affordable && !this.atCap && clearDist);

    const ghost = this._getGhost(this.kind);
    this._syncGhostVisibility();
    ghost.position.copy(this.targetPos);
    ghost.rotation.y = solved.yaw;

    const tint = this.valid ? COL_OK : COL_BAD;
    this.ghostMat.color.copy(tint);
    this.ghostWireMat.color.copy(tint);
    this.ghostMat.opacity = 0.34 + 0.08 * Math.sin((t || 0) * 6);
  }

  place(pack) {
    if (!this.active || !this.baseBuild || !this.valid) {
      this.onEvent?.('blocked', {
        kind: this.kind,
        affordable: this.affordable,
        atCap: this.atCap,
        maxItems: this.baseBuild?.maxItems ?? 48,
      });
      return null;
    }
    const rec = this.baseBuild.deploy(this.kind, this.targetPos, pack, {
      y: this.targetPos.y,
      yaw: this._solvedYaw ?? this.yaw,
    });
    if (rec) this.onEvent?.('place', rec);
    return rec;
  }

  scrapAimed(pack) {
    if (!this.active || !this.baseBuild || !this.aimedItem) return null;
    const res = this.baseBuild.dismantle(this.aimedItem.id, pack);
    if (res) {
      this.aimedItem = null;
      this.onEvent?.('scrap', res);
    }
    return res;
  }

  getHudState(pack = null) {
    const spec = TECH_RECIPES[this.kind];
    return {
      active: this.active,
      kind: this.kind,
      name: spec?.name || this.kind,
      category: spec?.category || 'tech',
      cost: spec?.cost || {},
      affordable: this.baseBuild ? this.baseBuild.canAfford(this.kind, pack) : false,
      snapped: this.snapped,
      valid: this.valid,
      powerLinks: this.powerLinks,
      hotspotPct: this.hotspotPct,
      aimedName: this.aimedItem ? (TECH_RECIPES[this.aimedItem.kind]?.name || this.aimedItem.kind) : null,
      count: this.baseBuild?.items.length ?? 0,
      maxItems: this.baseBuild?.maxItems ?? 48,
    };
  }
}
