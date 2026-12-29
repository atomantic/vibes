import * as THREE from 'three';
import { Builder } from './builder.js';

// Six-wheel surface rover. Local +x is forward. Wheels are separate meshes so
// they can spin; everything else is merged.
export function buildRover(scene, mats, at, { lightPool = null } = {}) {
  const b = new Builder();
  b.box(3.6, 0.5, 1.9, mats.hull, 0, 0.95, 0);
  b.box(3.0, 0.12, 2.3, mats.hullDark, 0, 0.65, 0);
  // cab
  b.box(1.4, 1.05, 1.7, mats.rust, 1.0, 1.72, 0);
  b.box(0.5, 0.7, 1.5, mats.screenBody, 1.72, 1.75, 0);
  b.plane(1.3, 0.6, mats.canopy, 1.98, 1.75, 0, { rotY: Math.PI / 2 });
  for (const z of [-0.85, 0.85]) b.plane(1.1, 0.6, mats.canopy, 1.0, 1.8, z, { rotY: z > 0 ? 0 : Math.PI });
  b.box(1.5, 0.08, 1.8, mats.hullDark, 1.0, 2.29, 0);
  // cargo bed with roll bars
  b.box(1.6, 0.6, 1.8, mats.hullDark, -0.9, 1.5, 0);
  b.box(1.4, 0.4, 1.5, mats.rust, -0.9, 1.55, 0, { ink: false });
  for (const z of [-0.8, 0.8]) b.cyl(0.05, 0.05, 1.1, 8, mats.frame, -0.3, 2.3, z, { ink: false });
  b.cyl(0.05, 0.05, 1.7, 8, mats.frame, -0.3, 2.85, 0, { rotX: Math.PI / 2, ink: false });
  // lights
  for (const z of [-0.65, 0.65]) b.box(0.08, 0.22, 0.3, mats.lightWarm, 1.82, 1.1, z, { ink: false });
  for (const z of [-0.7, 0.7]) b.box(0.06, 0.18, 0.3, mats.redLamp, -1.83, 1.05, z, { ink: false });
  // twin rear turbo thruster housings + ventral jump-jet pods (merged into body)
  for (const z of [-0.42, 0.42]) {
    b.cyl(0.22, 0.16, 0.52, 10, mats.hullDark, -1.92, 1.22, z, { rotZ: Math.PI / 2 });
    b.cyl(0.14, 0.14, 0.06, 10, mats.corePlasma, -2.18, 1.22, z, { rotZ: Math.PI / 2, ink: false });
  }
  for (const x of [-1.05, 1.05]) for (const z of [-0.72, 0.72]) {
    b.cyl(0.14, 0.19, 0.2, 8, mats.dark, x, 0.52, z, { ink: false });
  }
  // Sloped armored nose cowling, angled cargo-bed side skirts & wheel-arch fenders
  const nose = new THREE.BoxGeometry(0.95, 0.36, 1.72);
  nose.rotateZ(-0.34);
  nose.translate(2.02, 1.04, 0);
  b.add(nose, mats.hull, { angle: 50 });
  for (const sz of [-1, 1]) {
    const skirt = new THREE.BoxGeometry(1.65, 0.46, 0.18);
    skirt.rotateX(sz * 0.34);
    skirt.translate(-0.9, 1.56, sz * 0.94);
    b.add(skirt, mats.hull, { angle: 50 });
  }
  const rearSlope = new THREE.BoxGeometry(0.32, 0.58, 1.76);
  rearSlope.rotateZ(0.38);
  rearSlope.translate(-1.76, 1.48, 0);
  b.add(rearSlope, mats.hullDark, { angle: 50 });
  for (const x of [-1.25, 0, 1.25]) for (const z of [-1.14, 1.14]) {
    b.box(0.86, 0.08, 0.44, mats.hullDark, x, 0.62, z, { ink: false });
  }
  // antenna and dish
  b.cyl(0.03, 0.03, 1.6, 6, mats.frame, -1.4, 2.6, -0.6, { ink: false });
  b.box(0.3, 0.3, 0.06, mats.redLamp, -1.4, 3.4, -0.6, { ink: false });
  const dish = new THREE.SphereGeometry(0.35, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2.6);
  dish.rotateX(-Math.PI / 2 + 0.7); dish.translate(0.1, 2.5, 0.5);
  b.add(dish, mats.hullDark, { angle: 60 });
  // suspension arms
  for (const x of [-1.25, 0, 1.25]) for (const z of [-1.0, 1.0]) b.box(0.3, 0.14, 0.5, mats.frame, x, 0.7, z * 0.85, { ink: false });
  const group = b.finish(scene);

  const wheels = [];
  const steerPivots = [];
  const wheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.42, 14);
  wheelGeo.rotateX(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.47, 8);
  hubGeo.rotateX(Math.PI / 2);
  const rimRingGeo = new THREE.TorusGeometry(0.31, 0.032, 6, 16);
  const rimGlowMat = new THREE.MeshBasicMaterial({ color: 0x8ef4ff });
  const inkMat = new THREE.LineBasicMaterial({ color: 0x241c2e });
  for (const x of [-1.25, 0, 1.25]) for (const z of [-1.15, 1.15]) {
    const w = new THREE.Mesh(wheelGeo, mats.dark);
    w.add(new THREE.Mesh(hubGeo, mats.hull));
    const rim = new THREE.Mesh(rimRingGeo, rimGlowMat);
    rim.position.z = z > 0 ? 0.22 : -0.22;
    rim.layers.set(1);
    w.add(rim);
    const ink = new THREE.LineSegments(new THREE.EdgesGeometry(wheelGeo, 40), inkMat);
    ink.layers.set(1);
    w.add(ink);
    if (x > 0) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0, z);
      pivot.add(w);
      group.add(pivot);
      steerPivots.push(pivot);
    } else {
      w.position.set(x, 0, z);
      group.add(w);
    }
    wheels.push(w);
  }
  // Toggleable volumetric twin headlight beams + warm pool (L key while driving)
  const headlights = new THREE.Group();
  const beamGeo = new THREE.ConeGeometry(2.4, 14, 12, 1, true);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(7.0, 0, 0);
  for (const z of [-0.65, 0.65]) {
    const beam = new THREE.Mesh(beamGeo, mats.beam);
    beam.position.set(1.85, 1.0, z);
    beam.rotation.z = -0.1;
    beam.layers.set(1);
    headlights.add(beam);
  }
  // Registered in the global PointLight pool when available so toggling headlights
  // never changes NUM_POINT_LIGHTS or rebuilds lit shaders mid-frame.
  let headLight;
  if (lightPool) {
    headLight = lightPool.register({
      position: [5.5, 1.4, 0],
      color: 0xfff1d2,
      intensity: 0,
      distance: 26,
      decay: 1.8,
      priority: 8,
      parent: group,
      snap: true,
    });
  } else {
    headLight = new THREE.PointLight(0xfff1d2, 0, 26, 1.8);
    headLight.position.set(5.5, 1.4, 0);
    group.add(headLight);
  }
  headlights.visible = false;
  group.add(headlights);

  // Twin rear plasma turbo plumes (layer 1 for bloom without outlines)
  const boostPlumes = new THREE.Group();
  const outerPlumeGeo = new THREE.ConeGeometry(0.22, 2.2, 10, 1, true);
  outerPlumeGeo.rotateZ(-Math.PI / 2);
  outerPlumeGeo.translate(-1.1, 0, 0);
  const innerPlumeGeo = new THREE.ConeGeometry(0.11, 1.4, 8, 1, true);
  innerPlumeGeo.rotateZ(-Math.PI / 2);
  innerPlumeGeo.translate(-0.7, 0, 0);
  const boostOuterMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide });
  const boostInnerMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  for (const z of [-0.42, 0.42]) {
    const outer = new THREE.Mesh(outerPlumeGeo, boostOuterMat);
    const inner = new THREE.Mesh(innerPlumeGeo, boostInnerMat);
    outer.position.set(-2.18, 1.22, z);
    inner.position.set(-2.18, 1.22, z);
    outer.layers.set(1);
    inner.layers.set(1);
    boostPlumes.add(outer, inner);
  }
  boostPlumes.visible = false;
  group.add(boostPlumes);

  // Four ventral jump-jet thruster cones
  const jumpPlumes = new THREE.Group();
  const jetConeGeo = new THREE.ConeGeometry(0.22, 1.45, 8, 1, true);
  jetConeGeo.rotateX(Math.PI);
  jetConeGeo.translate(0, -0.72, 0);
  const jumpMat = new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide });
  for (const x of [-1.05, 1.05]) for (const z of [-0.72, 0.72]) {
    const cone = new THREE.Mesh(jetConeGeo, jumpMat);
    cone.position.set(x, 0.44, z);
    cone.layers.set(1);
    jumpPlumes.add(cone);
  }
  jumpPlumes.visible = false;
  group.add(jumpPlumes);

  // Bright brake / drift tail glow strips
  const brakeLamps = new THREE.Group();
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff3b4e, transparent: true, opacity: 0.95 });
  const brakeGeo = new THREE.BoxGeometry(0.1, 0.24, 0.36);
  for (const z of [-0.7, 0.7]) {
    const lamp = new THREE.Mesh(brakeGeo, brakeMat);
    lamp.position.set(-1.87, 1.05, z);
    lamp.layers.set(1);
    brakeLamps.add(lamp);
  }
  brakeLamps.visible = false;
  group.add(brakeLamps);

  // World-space Serath dust plumes (1 instanced draw call while driving, 0 when parked)
  const dustMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false });
  const dustMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.32, 0), dustMat, 40);
  dustMesh.layers.set(1);
  dustMesh.frustumCulled = false;
  dustMesh.count = 0;
  const baseDust = new THREE.Color(0xcab2e0);
  for (let i = 0; i < 40; i++) dustMesh.setColorAt(i, baseDust);
  if (dustMesh.instanceColor) dustMesh.instanceColor.needsUpdate = true;
  scene.add(dustMesh);

  // Pivoting Roof-Mounted Pulse/Mining Turret (chamfered armored housing, sensor pod & dual muzzle brakes!)
  const turretYaw = new THREE.Group();
  turretYaw.position.set(0.95, 2.34, 0);
  const tBase = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.16, 12), mats.hullDark);
  tBase.position.y = 0.08;
  const tRing = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.03, 6, 16), new THREE.MeshBasicMaterial({ color: 0x8ef4ff }));
  tRing.rotation.x = Math.PI / 2;
  tRing.position.y = 0.16;
  tRing.layers.set(1);
  turretYaw.add(tBase, tRing);
  const turretPitch = new THREE.Group();
  turretPitch.position.set(0, 0.25, 0);
  const tPod = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 0.72, 6), mats.rust);
  tPod.rotation.z = Math.PI / 2;
  tPod.scale.set(0.7, 1, 1.15);
  const tSensor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.18), mats.hullDark);
  tSensor.position.set(0.12, 0.18, 0.22);
  const tEye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), new THREE.MeshBasicMaterial({ color: 0x8ef4ff }));
  tEye.position.set(0.3, 0.18, 0.22);
  tEye.layers.set(1);
  turretPitch.add(tPod, tSensor, tEye);
  const barrelGeo = new THREE.CylinderGeometry(0.05, 0.068, 0.96, 8);
  barrelGeo.rotateZ(Math.PI / 2);
  const muzzleGeo = new THREE.CylinderGeometry(0.078, 0.065, 0.16, 8);
  muzzleGeo.rotateZ(Math.PI / 2);
  for (const sz of [-0.19, 0.19]) {
    const brl = new THREE.Mesh(barrelGeo, mats.hullDark);
    brl.position.set(0.6, 0, sz);
    const brake = new THREE.Mesh(muzzleGeo, mats.frame);
    brake.position.set(1.06, 0, sz);
    turretPitch.add(brl, brake);
  }
  turretYaw.add(turretPitch);
  group.add(turretYaw);

  group.position.copy(at);
  const obstacle = { x0: -2.1, x1: 2.1, z0: -1.5, z1: 1.5, y0: -0.8, y1: 3.0, frame: group };
  return {
    group,
    wheels,
    steerPivots,
    turretYaw,
    turretPitch,
    obstacle,
    headlights,
    headLight,
    boostPlumes,
    boostOuterMat,
    jumpPlumes,
    jumpMat,
    brakeLamps,
    dustMesh,
  };
}
