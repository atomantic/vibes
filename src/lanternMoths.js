// The Bellwether's roll call. A single draw carries the released swarm and
// the twelve stragglers that follow a pilot who lights the belt.
import * as THREE from 'three';

const BROOD = 509;
const ESCORT = 12;
const LIFETIME = 6;
const TAU = 2 * Math.PI;

// One half of a moth, facing +Y. Paired instances fold around the abdomen.
// The pale forewing tips and the smaller, scalloped hind wings stay legible
// even when the insect occupies only a few pixels of the orbital sky.
function wing() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0,          0.12, 0.33, 0,   0.86, 0.62, 0,
    0.71, 0.12, 0,   0.42, 0, 0,      0.54, -0.24, 0,
    0.31, -0.55, 0,  0.06, -0.2, 0,   0.04, 0.45, 0,
    0, -0.45, 0,     0.51, 0.42, 0,   0.6, 0.1, 0,
  ], 3));
  g.setIndex([
    0, 1, 10, 10, 2, 3, 10, 11, 3, 0, 10, 11, 0, 11, 4,
    0, 4, 5, 0, 5, 6, 0, 6, 7, 8, 7, 9,
  ]);
  g.setAttribute('color', new THREE.Float32BufferAttribute([
    0.4, 0.16, 0.22, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.4, 0.4, 0.6, 1, 1, 1,
    1, 1, 1, 0.3, 0.13, 0.3, 1, 1, 1, 1, 1, 1, 1, 0.76, 0.75, 0.7, 0.58, 0.68,
  ], 3));
  return g;
}

export class LanternMoths {
  constructor(parent) {
    this.mesh = new THREE.InstancedMesh(
      wing(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }),
      BROOD * 2,
    );
    this.mesh.layers.set(1);
    this.mesh.frustumCulled = false;
    this._world = new THREE.Matrix4();
    this._bank = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
    this._size = new THREE.Vector3();
    this._wing = new THREE.Matrix4();
    this._launch = new THREE.Quaternion();
    this._origin = new THREE.Vector3();
    this._position = new THREE.Vector3();
    const color = new THREE.Color();
    for (let i = 0; i < BROOD; i++) {
      color.setHex(i % 3 === 0 ? 0xffbd4c : i % 3 === 1 ? 0x76ffee : 0xffe6bf);
      this.mesh.setColorAt(i * 2, color);
      this.mesh.setColorAt(i * 2 + 1, color);
    }
    parent.add(this.mesh);
    this.reset();
  }

  reset() {
    this.mesh.visible = false;
    this.mesh.count = 0;
    this.time = 0;
    this.age = LIFETIME;
  }

  hide() {
    this.age = LIFETIME;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  release(flagship) {
    this.age = 0;
    this._launch.copy(flagship.mesh.quaternion);
    this._origin.copy(flagship.pos);
  }

  _pair(i, yaw, size, escort = false) {
    const flap = 0.25 + Math.sin(i * 23 + this.time * 31) * 0.88;
    this._world.makeRotationZ(yaw);
    if (escort) this._world.premultiply(this._bank);
    this._world.scale(this._size.setScalar(size)).setPosition(this._position);
    this.mesh.setMatrixAt(i * 2, this._wing.makeRotationY(flap).premultiply(this._world));
    this.mesh.setMatrixAt(i * 2 + 1, this._wing.makeRotationY(Math.PI - flap).premultiply(this._world));
  }

  update(dt, shuttle, linked) {
    this.time += dt;
    this.age += dt;
    if (!shuttle) this.age = LIFETIME;
    if (this.age < LIFETIME) {
      // Spill out in three separate streams and fan out over the pilot.
      this.mesh.position.copy(this._origin);
      this.mesh.quaternion.copy(this._launch);
      this.mesh.count = 2 * BROOD;
      for (let i = 0; i < BROOD; i++) {
        const progress = Math.max(0, Math.min(1, (this.age - (i % 53) * 0.03) / 4.4));
        const a = (i % 3) * TAU / 3 + progress * 3.5 + Math.sin(i * 37) * (0.18 + progress);
        const r = progress * (135 + i % 101) + Math.sin(i * 17 + this.time * 5) * 3;
        const z = progress * (150 + i % 131) + Math.cos(i * 13) * 14;
        this._position.set(Math.cos(a) * r, Math.sin(a) * r, z);
        this._pair(i, a, Math.min(1, progress * 10, (1 - progress) * 5) * 1.5);
      }
    } else if (shuttle && linked) {
      this.mesh.position.copy(shuttle.group.position);
      this.mesh.quaternion.copy(shuttle.group.quaternion);
      this.mesh.count = 2 * ESCORT;
      for (let i = 0; i < ESCORT; i++) {
        const a = i * 4 + this.time * (1 + (i % 4) * 0.2);
        this._position.set(-12 - i * 0.55, 2 + Math.cos(a), (i % 2 ? 1 : -1) * (3.2 + Math.sin(a) + 0.18 * i));
        this._pair(i, Math.sin(a) * 0.8, 0.18, true);
      }
    } else this.mesh.count = 0;
    this.mesh.visible = this.mesh.count > 0;
    if (this.mesh.visible) {
      this.mesh.instanceMatrix.clearUpdateRanges();
      this.mesh.instanceMatrix.addUpdateRange(0, this.mesh.count * 16);
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
