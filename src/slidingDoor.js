import * as THREE from 'three';
import { damp } from './util.js';

// The mesh can be local to a deck, but the collision bounds, trigger, and
// sound source all use world coordinates. Only the bottom edge moves in
// the obstacle index, so the occupied XZ cells never need rebuilding.
export class SlidingDoor {
  constructor(mesh, center, slide, { zones, exterior = false } = {}) {
    this.mesh = mesh;
    this.center = center;
    this.baseY = mesh.position.y;
    this.slide = slide;
    this.zones = zones;
    this.exterior = exterior;
    this.lift = 0;
    const { width, height, depth } = mesh.geometry.parameters;
    const acrossZ = Math.abs(Math.sin(mesh.rotation.y)) > 0.5;
    const dx = (acrossZ ? depth : width) / 2;
    const dz = (acrossZ ? width : depth) / 2;
    this.height = height;
    this.worldPos = new THREE.Vector3(center.x, center.y + height / 2, center.z);
    this.obstacle = {
      x0: center.x - dx, x1: center.x + dx, z0: center.z - dz, z1: center.z + dz,
      y0: center.y, y1: center.y + height, slidingDoor: true,
    };
  }

  update(dt, pos, zone, guide) {
    const { center, obstacle, zones, mesh } = this;
    const sameFloor = Math.abs(pos.y - center.y) < 2.2;
    // A restore or fast travel can place the pilot right in the threshold.
    const occupied = sameFloor && pos.x >= obstacle.x0 - 0.35 && pos.x <= obstacle.x1 + 0.35
      && pos.z >= obstacle.z0 - 0.35 && pos.z <= obstacle.z1 + 0.35;
    const adjacent = !zones || zones.includes(zone);
    const near = adjacent && sameFloor && Math.hypot(pos.x - center.x, pos.z - center.z) < 3.2;
    const leading = guide && Math.hypot(guide.x - center.x, guide.z - center.z) < 2.2;
    const open = Boolean(occupied || near || leading);
    const changed = this.open !== undefined && this.open !== open;
    this.open = open;
    // Never expose a culled room down the corridor or on the other deck.
    const target = open ? this.slide : 0;
    this.lift = occupied || !adjacent ? target : damp(this.lift, target, 6, dt);
    obstacle.y0 = center.y + this.lift;
    if (zones) {
      // Shearwater shutters roll into the lintel. Translating the whole
      // panel would send the top of a Deck 02 shutter through Deck 01.
      mesh.scale.y = 1 - this.lift / this.height;
      mesh.position.y = this.baseY + this.lift / 2;
    } else {
      // Kestrel's taller housings take the entire printed pressure door.
      mesh.position.y = this.baseY + this.lift;
    }
    return changed;
  }
}
