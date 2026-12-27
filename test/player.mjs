// Pure-Node unit tests for the Playable Exo-Suit Character Rig (src/player.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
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

// Blender-authored GLB loads & mounts all 11 articulated parts cleanly
import { readFileSync } from 'node:fs';
const glbRaw = readFileSync(new URL('../src/assets/exosuit.glb', import.meta.url));
const glbBuf = glbRaw.buffer.slice(glbRaw.byteOffset, glbRaw.byteOffset + glbRaw.byteLength);
assert.equal(player.loadFromBuffer(glbBuf), true, 'Blender Exo-Suit GLB parses and mounts cleanly');
assert.equal(player.glbLoaded, true, 'glbLoaded flag set after mounting GLB');
assert.ok(player.fpArms.userData.glb, 'Blender 1st-person gloved arms mounted');
player.setPreset('solar');
assert.equal(player.mats.primary.color.getHex(), SUIT_PRESETS.solar.primary, 'live preset recolors mounted GLB materials');

console.log('player: Exo-Suit Blender GLB rig, 1st/3rd-person visibility, backpack VFX & suit presets passed');
