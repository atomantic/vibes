// Pure-Node unit tests for the Playable Exo-Suit Character Rig (src/player.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { stepLength } = await import('../src/controls.js');
const { PlayerRig, SUIT_PRESETS, SUIT_PRESET_IDS } = await import('../src/player.js');

const scene = new THREE.Scene();
const player = new PlayerRig(scene, { preset: 'kestrel' });

assert.ok(SUIT_PRESET_IDS.length >= 5, '5 distinct Exo-Suit color presets defined');
assert.ok(player.armR?.handSocket, 'right-hand weapon socket exists for 3rd-person tool attachment');
assert.ok(player.fpArms?.userData?.right && player.fpArms?.userData?.left, 'first-person sculpted forearms & gloved hands built');

const mockControls = {
  mode: 'walk',
  pos: new THREE.Vector3(10, 0, -15),
  vel: new THREE.Vector3(0, 0, -4.5),
  yaw: 0.4,
  pitch: 0.15,
  grounded: true,
  sliding: false,
  slamming: false,
  jetting: false,
  dashTimer: 0,
  evaThrust: 0,
  exoRoll: 0,
};

// First-person: lower body stays visible (for legs/boots), upperBody hidden, fpArms shown when tool held
player.update(0.05, 1.0, { controls: mockControls, thirdPerson: false, visible: true, tool: 'blaster', ads: false });
assert.equal(player.root.visible, true, 'player lower body visible in 1st-person');
assert.equal(player.upperBody.visible, false, 'player upperBody/helmet hidden in 1st-person to prevent clipping');
assert.equal(player.fpArms.visible, true, '1st-person gloved arms visible when holding blaster');

// Third-person: full character rig visible, fpArms hidden, backpack jet flames respond to jetpack
mockControls.grounded = false;
mockControls.jetting = true;
player.update(0.05, 1.1, { controls: mockControls, thirdPerson: true, visible: true, tool: 'multitool', ads: true, shieldFrac: 0.5, fuelFrac: 0.4 });
assert.equal(player.root.visible, true, 'player rig visible in 3rd-person');
assert.equal(player.upperBody.visible, true, 'full torso, helmet & backpack visible in 3rd-person');
assert.equal(player.fpArms.visible, false, '1st-person arms hidden in 3rd-person');
assert.equal(player.jetFlames.visible, true, 'twin backpack jetpack flames ignite while jetting');
assert.ok(Math.abs(player.fuelBarMesh.scale.y - 0.4) < 0.01, 'diegetic backpack fuel bar tracks jetpack fuel');
assert.ok(Math.abs(player.shieldBarMesh.scale.y - 0.5) < 0.01, 'diegetic backpack shield bar tracks suit shield');
assert.ok(player.armR.shoulder.rotation.x > 0.8, 'right arm raises cleanly to aim held multitool');

// Suit customization updates live material colors
assert.equal(player.setPreset('vanguard'), true, 'setPreset switches suit theme');
assert.equal(player.mats.accent.color.getHex(), SUIT_PRESETS.vanguard.accent, 'accent color updates live');
assert.equal(player.setPreset('unknown'), false, 'invalid preset rejected cleanly');

// The Blender model must not replace the working rig with a partial body.
import { readFileSync } from 'node:fs';
const glbRaw = readFileSync(new URL('../src/assets/exosuit.glb', import.meta.url));
const glbBuf = glbRaw.buffer.slice(glbRaw.byteOffset, glbRaw.byteOffset + glbRaw.byteLength);
assert.equal(player._mountGLBParts({ suit_head: new THREE.Group(), suit_torso: new THREE.Group() }), false);
assert.equal(player.armR.upperMesh.visible, true, 'an incomplete suit leaves the procedural arm intact');
assert.equal(player.loadFromBuffer(glbBuf), true, 'Blender Exo-Suit GLB parses and mounts cleanly');
assert.equal(player.glbLoaded, true, 'glbLoaded flag set after mounting GLB');
assert.ok(player.fpArms.userData.glb, 'Blender 1st-person gloved arms mounted');
player.setPreset('solar');
assert.equal(player.mats.primary.color.getHex(), SUIT_PRESETS.solar.primary, 'live preset recolors mounted GLB materials');

for (const side of ['L', 'R']) {
  const arm = player['arm' + side], leg = player['leg' + side];
  assert.equal(player.root.getObjectByName('suit_arm' + side)?.parent, arm.shoulder);
  assert.equal(player.root.getObjectByName('suit_forearm' + side)?.parent, arm.elbow);
  assert.equal(player.root.getObjectByName('suit_hand' + side)?.parent, arm.wrist);
  assert.equal(player.root.getObjectByName('suit_boot' + side)?.parent, leg.ankle);
  assert.equal(arm.handSocket.parent, arm.wrist);
  assert.equal(arm.foreMesh.visible, false);
}

// The authored material slots batch down to a single paint draw per joint,
// plus the lens and isolated emissive details. A palette swap must change
// the actual exported surfaces, including the viewmodel.
const joints = [];
for (const group of [player.root, player.fpArms]) {
  group.traverse((g) => { if (g.isGroup && g.name.startsWith('suit_')) joints.push(g); });
}
assert.equal(joints.length, 17);
assert.ok(joints.reduce((count, g) => count + g.children.length, 0) <= 26, 'bound suit draws across both views');
for (const joint of joints) {
  const paint = joint.children.filter((m) => m.material?.vertexColors);
  assert.equal(paint.length, 1, joint.name + ' painted as a batch');
  assert.equal(paint[0].geometry.attributes.position.count, paint[0].geometry.attributes.color.count);
}
const glove = player.fpArms.userData.glb.children.find((m) => m.material.vertexColors);
const paint = glove.geometry.attributes.color;
const solarColors = paint.array.slice();
assert.ok(player.setPreset('aurora'));
assert.notDeepEqual(paint.array, solarColors, 'livery repaints the visible arms');
assert.equal(player.mats.lens.uniforms.tint.value.getHex(), SUIT_PRESETS.aurora.visor);
assert.ok(player.setPreset('solar'));
assert.deepEqual(paint.array, solarColors, 'preset changes are reversible');

const controls = { ...mockControls, grounded: true, jetting: false, vel: new THREE.Vector3() };
const pose = (options = {}, dt = 1 / 60) => player.update(dt, 2, { controls, thirdPerson: true, ...options });
const at = (node) => node.getWorldPosition(new THREE.Vector3());
const rotation = (node) => node.getWorldQuaternion(new THREE.Quaternion());
const right = player.armR.handSocket, left = player.armL.handSocket;
const hold = { tool: 'blaster' };
for (const adsZoom of [0, 0.5, 1]) for (const pitch of [-0.83, 0, 0.92]) {
  Object.assign(controls, { adsZoom, pitch });
  for (let i = 0; i < 110; i++) pose(hold);
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(rotation(right));
  const sightline = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, controls.yaw, 0, 'YXZ'));
  assert.ok(forward.distanceTo(sightline) < 1e-5, 'right wrist follows the sightline at every zoom and pitch');
  const brace = at(left).sub(at(right)).applyQuaternion(rotation(right).invert());
  assert.ok(brace.distanceTo(new THREE.Vector3(-0.066, 0.015, -0.19)) < 1e-5, 'support glove stays under the receiver');
  assert.ok(Math.abs(player.armR.elbow.rotation.x) > 0.3, 'elbow flexes while aiming');
}
const resting = at(right);
for (let i = 0; i < 12; i++) pose(hold, 0);
assert.ok(at(right).distanceTo(resting) < 1e-8, 'a frozen pose never accumulates rotation');
for (let i = 0; i < 8; i++) pose({ ...hold, recoil: 0.7 });
assert.ok(at(right).distanceTo(resting) > 0.01, 'recoil travels through the wrist');

const dialBar = (material) => player.bracer.dial.children.find((m) => m.material === material).geometry;
const fp = { ...hold, thirdPerson: false };
pose({ ...fp, fuelFrac: 0, shieldFrac: 0.5 });
assert.equal(dialBar(player.mats.fuelBar).drawRange.count, 0);
const shield = dialBar(player.mats.shieldBar);
assert.equal(shield.drawRange.count, shield.index.count / 2);
pose({ ...fp, fuelFrac: 1, shieldFrac: 1 });
assert.equal(shield.drawRange.count, shield.index.count);
assert.ok(player.fpArms.visible && player.bracer.dial.visible);

// Step through a full cycle at jogging and running speeds. Advance both
// world position and the real Controls footstep phase. An ankle resting at
// sole height must be stationary in world space until the boot lifts.
const origin = controls.pos.clone();
controls.pitch = controls.yaw = 0;
controls.stepPhase = 0;
for (const speed of [3.2, 5.5]) {
  controls.vel.set(0, 0, -speed);
  for (let i = 0; i < 120; i++) pose();
  const length = stepLength(speed);
  const phase = controls.stepPhase;
  for (const [i, leg] of [player.legL, player.legR].entries()) {
    const foot = leg.ankle;
    let planted;
    for (let frame = 0; frame <= 30; frame++) {
      const distance = frame * length / 30;
      controls.pos.z = origin.z - i * length - distance;
      controls.stepPhase = phase + i + distance / length;
      pose({}, length / 30 / speed);
      if (frame === 0) planted = at(foot);
      if (distance <= 0.68) {
        assert.ok(Math.abs(at(foot).y - controls.pos.y - 0.1) < 1e-5, 'sole rests on the ground in stance');
        assert.ok(at(foot).distanceTo(planted) < 1e-5, 'stance foot stays fixed as the root moves');
        assert.ok(new THREE.Vector3(0, 1, 0).applyQuaternion(rotation(foot)).y > 0.999, 'sole stays level in stance');
      }
    }
    assert.ok(at(foot).y > origin.y + 0.18, 'recovering foot leaves the floor before the next heel strike');
  }
}
controls.pos.copy(origin);
const startPhase = controls.stepPhase;

// At either heel strike each free arm swings opposite its own leg. Looking
// through the unarmed visor lets the surveyor back up without turning around.
for (const direction of [-1, 1]) {
  controls.vel.set(0, 0, direction * 5.5);
  const unarmed = { ads: direction > 0 };
  for (let i = 0; i < 90; i++) pose(unarmed);
  for (const phase of [0, 1]) {
    controls.stepPhase = startPhase + phase;
    pose(unarmed);
    for (const side of ['L', 'R']) {
      const wristZ = at(player['arm' + side].wrist).z - controls.pos.z;
      const ankleZ = at(player['leg' + side].ankle).z - controls.pos.z;
      assert.ok(wristZ * ankleZ < -0.04, `free ${side} arm counterbalances the step at ${phase}, direction ${direction}`);
    }
  }
}

// A drawn weapon fixes facing to camera yaw during strafing and backing up.
controls.vel.set(5.5, 0, 0);
controls.stepPhase = startPhase + 1;
for (let i = 0; i < 90; i++) pose(hold);
const wide = at(player.legR.ankle).x - at(player.legL.ankle).x;
controls.stepPhase = startPhase;
pose(hold);
const narrow = at(player.legR.ankle).x - at(player.legL.ankle).x;
assert.ok(wide > 0.55 && narrow > 0.15 && narrow < 0.24, 'strafe steps apart and back without crossing the feet');
assert.ok(new THREE.Vector3(0, 1, 0).applyQuaternion(rotation(player.legL.ankle)).y > 0.999);
const plantedSide = at(player.legL.ankle);
for (let i = 1; i <= 30; i++) {
  controls.pos.x = origin.x + i * 0.01;
  controls.stepPhase = startPhase + i * 0.01 / stepLength(5.5);
  pose(hold, 0.01 / 5.5);
  if (i <= 24) assert.ok(at(player.legL.ankle).distanceTo(plantedSide) < 1e-5, 'strafe stance stays planted');
}
assert.ok(at(player.legL.ankle).y > origin.y + 0.105, 'side step lifts before the feet cross');
controls.pos.copy(origin);
controls.stepPhase = startPhase;
controls.vel.set(0, 0, 5.5);
for (let i = 0; i < 90; i++) pose(hold);
assert.ok(at(player.legL.ankle).z > at(player.legR.ankle).z + 0.6, 'backpedal reverses the step');

// Check the actual posed GLB through slide entry, hold and release. A
// plausible ankle pivot alone would miss a toe rotating through the floor.
const footMeshes = ['suit_bootL', 'suit_bootR', 'suit_shinL', 'suit_shinR']
  .map((name) => player.root.getObjectByName(name).children.filter((m) => m.isMesh));
const vertex = new THREE.Vector3();
function lowest(meshes) {
  let min = Infinity;
  for (const mesh of meshes) {
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      min = Math.min(min, vertex.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).y);
    }
  }
  return min;
}
controls.vel.set(0, 0, -5.5);
for (let i = 0; i < 90; i++) pose();
for (let frame = 0; frame < 240; frame++) {
  controls.sliding = frame < 120;
  controls.pos.z -= 5.5 / 60;
  controls.stepPhase += 5.5 / stepLength(5.5) / 60;
  pose();
  player.root.updateMatrixWorld(true);
  const heights = footMeshes.map(lowest);
  assert.ok(heights.every((y) => y >= origin.y - 1e-5), `both boots and shins stay above the floor on frame ${frame}`);
  if (frame >= 60 && frame < 120) {
    assert.ok(heights.slice(0, 2).every((y) => y < origin.y + 1e-4), 'both soles touch during a slide');
    assert.ok(at(player.legL.ankle).z < at(player.legR.ankle).z - 0.5, 'lead leg extends while the other tucks');
  }
}

console.log('player: articulated suit, live paint, bracer telemetry, two-hand aim and stride passed');
