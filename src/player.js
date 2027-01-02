// The surveyor's articulated suit. A lightweight rig works immediately, then
// the Blender model mounts on its joints when a player first needs it.
import * as THREE from 'three';
import { Builder, mergeGeometries } from './builder.js';
import { loadGLB, parseGLB } from './glbLoader.js';
import { clamp, damp } from './util.js';
import { stepLength } from './controls.js';

const EXOSUIT_GLB_URL = new URL('./assets/exosuit.glb', import.meta.url).href;

export const SUIT_PRESETS = {
  kestrel: { name: 'Kestrel White', primary: 0xfff4dd, dark: 0x383149, accent: 0x42d4c7, visor: 0x7ef6ff },
  vanguard: { name: 'Crimson Vanguard', primary: 0x352c45, dark: 0x1b1526, accent: 0xe25663, visor: 0xffc94d },
  solar: { name: 'Solar Explorer', primary: 0xf4ebd6, dark: 0x2e253d, accent: 0xf2b05e, visor: 0x7fffe0 },
  aurora: { name: 'Aurora Void', primary: 0x25203b, dark: 0x161224, accent: 0xe074d4, visor: 0x8ff0da },
  nomad: { name: 'Serath Nomad', primary: 0xdecbb8, dark: 0x382836, accent: 0xd96a4e, visor: 0x7cc8ff },
};
export const SUIT_PRESET_IDS = Object.keys(SUIT_PRESETS);

function angleDiff(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function makePart(buildFn, opts = {}) {
  const b = new Builder();
  buildFn(b);
  const g = b.finish(new THREE.Group());
  g.traverse((o) => {
    if (opts.castShadow && o.isMesh) o.castShadow = true;
  });
  return g;
}

// Helper: aligns a smooth cylinder limb seamlessly from point A to point B (zero gap/floating joints!)
function fpLimb(b, mat, a, c, r0, r1) {
  const va = new THREE.Vector3(...a), vc = new THREE.Vector3(...c);
  const g = new THREE.CylinderGeometry(r1, r0, va.distanceTo(vc), 12);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vc.clone().sub(va).normalize()));
  g.translate((va.x + vc.x) * 0.5, (va.y + vc.y) * 0.5, (va.z + vc.z) * 0.5);
  b.add(g, mat, { angle: 55 });
}

// First-person sculpted gloved right hand + forearm + seamlessly joined left bracing forearm.
function buildFirstPersonArms(mats) {
  const root = new THREE.Group();

  // Right arm gripping the tool handle with rounded sculpted glove fingers & visible forearm
  const right = makePart((b) => {
    // Rounded sculpted glove palm & knuckle wrap around grip
    const palm = new THREE.CapsuleGeometry(0.036, 0.055, 5, 10);
    palm.rotateX(0.28);
    palm.scale(1.0, 1.0, 1.15);
    palm.translate(0.0, -0.082, 0.068);
    b.add(palm, mats.dark, { angle: 55 });
    const thumb = new THREE.CapsuleGeometry(0.015, 0.048, 4, 8);
    thumb.rotateX(Math.PI / 2 - 0.15);
    thumb.rotateY(0.28);
    thumb.translate(-0.038, -0.045, 0.042);
    b.add(thumb, mats.dark, { angle: 55 });
    // Continuous forearm brought comfortably into frame toward bottom-right
    fpLimb(b, mats.accent, [0.008, -0.09, 0.105], [0.032, -0.115, 0.165], 0.046, 0.052);
    fpLimb(b, mats.primary, [0.032, -0.115, 0.165], [0.16, -0.27, 0.52], 0.052, 0.068);
  });
  root.add(right);

  // Left support forearm sweeping continuously from bottom-left up to cradle the underbarrel!
  const left = makePart((b) => {
    // Rounded gloved fingers & palm cradling underbarrel foregrip
    const cradle = new THREE.CapsuleGeometry(0.032, 0.052, 5, 10);
    cradle.rotateZ(Math.PI / 2);
    cradle.translate(-0.014, -0.064, -0.155);
    b.add(cradle, mats.dark, { angle: 55 });
    const wrap = new THREE.CapsuleGeometry(0.016, 0.046, 4, 8);
    wrap.rotateZ(-0.18);
    wrap.translate(-0.046, -0.042, -0.152);
    b.add(wrap, mats.dark, { angle: 55 });
    // Seamlessly joined wrist cuff -> armored forearm sweeping off-screen bottom-left
    fpLimb(b, mats.accent, [-0.035, -0.072, -0.135], [-0.082, -0.102, -0.078], 0.044, 0.05);
    fpLimb(b, mats.primary, [-0.082, -0.102, -0.078], [-0.34, -0.31, 0.28], 0.05, 0.068);
  });
  // Glowing holographic wrist telemetry screen angled cleanly upward toward the player's eyes!
  const wristScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.01, 0.064),
    mats.visorGlow,
  );
  wristScreen.position.set(-0.064, -0.044, -0.098);
  wristScreen.rotation.set(0.32, 0.42, -0.45);
  wristScreen.layers.set(1);
  left.add(wristScreen);
  root.add(left);

  root.userData = { right, left, wristScreen };
  return root;
}

export class PlayerRig {
  constructor(scene, { toon, preset = 'kestrel', glbUrl = EXOSUIT_GLB_URL } = {}) {
    this.scene = scene;
    this.glbLoaded = false;
    this.presetId = SUIT_PRESETS[preset] ? preset : 'kestrel';
    const p = SUIT_PRESETS[this.presetId];

    // Dedicated reactive toon materials so suit color customization updates live in 0ms!
    const makeMat = (hex) => (toon?.make ? toon.make({ color: hex }) : new THREE.MeshBasicMaterial({ color: hex }));
    this.mats = {
      primary: makeMat(p.primary),
      dark: makeMat(p.dark),
      accent: makeMat(p.accent),
      metal: makeMat(0x847992),
      safety: makeMat(0xff662e),
      fold: makeMat(0xb52e27),
      ink: makeMat(0x1a132c),
      ivory: makeMat(0xfff4dd),
      visorGlow: new THREE.MeshBasicMaterial({ color: p.visor, fog: false }),
      flameOuter: new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide }),
      flameInner: new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide }),
      fuelBar: new THREE.MeshBasicMaterial({ color: 0x8ef4ff, fog: false }),
      shieldBar: new THREE.MeshBasicMaterial({ color: 0x7fffe0, fog: false }),
      scanGlow: new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.85, fog: false }),
    };

    this.mats.lens = visorLens(this.mats.visorGlow.color);
    this.root = new THREE.Group();
    this.root.name = 'playerRig';

    // --- 1. Hips & Utility Belt (pivot at y = 0.94; local -z is forward to match Controls yaw!)
    this.hips = new THREE.Group();
    this.hips.position.y = 0.958;
    const pelvisMesh = makePart((b) => {
      const pel = new THREE.CylinderGeometry(0.185, 0.16, 0.19, 12);
      pel.scale(1.08, 1, 0.72);
      b.add(pel, this.mats.primary, { angle: 50 });
      const belt = new THREE.CylinderGeometry(0.194, 0.194, 0.06, 12);
      belt.scale(1.08, 1, 0.74);
      belt.translate(0, 0.085, 0);
      b.add(belt, this.mats.dark, { angle: 50 });
      b.box(0.095, 0.06, 0.04, this.mats.accent, 0, 0.085, -0.14, { ink: false });
      for (const s of [-1, 1]) {
        b.box(0.055, 0.11, 0.09, this.mats.dark, s * 0.21, 0.03, 0.01);
      }
    }, { castShadow: true });
    this.hips.add(pelvisMesh);
    this._fallbackParts = { pelvis: [pelvisMesh], torso: [], head: [], thighL: [], shinL: [], thighR: [], shinR: [], armL: [], armR: [] };
    this.root.add(this.hips);

    // --- 2. Articulated Legs (wider athletic stance, subtle toe-out, sculpted EVA boots)
    const buildLeg = (side) => {
      const hipPivot = new THREE.Group();
      hipPivot.position.set(side * 0.132, -0.04, 0);
      const toeYaw = side * -0.09;
      hipPivot.rotation.set(0, toeYaw, 0, 'YZX');

      const thighMesh = makePart((b) => {
        b.cyl(0.096, 0.078, 0.44, 10, this.mats.primary, 0, -0.22, 0);
        // Sculpted outer thigh armor pad
        b.box(0.045, 0.22, 0.12, this.mats.dark, side * 0.082, -0.19, 0.0, { ink: false });
      }, { castShadow: true });
      hipPivot.add(thighMesh);

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -0.44, 0);
      const shinMesh = makePart((b) => {
        // Smooth dark knee joint sphere
        const kBall = new THREE.SphereGeometry(0.072, 10, 8);
        b.add(kBall, this.mats.dark, { ink: false });
        // Curved wrap-around knee armor shell facing -z (forward!)
        const kGuard = new THREE.CylinderGeometry(0.088, 0.078, 0.15, 10, 1, false, Math.PI * 0.64, Math.PI * 0.72);
        kGuard.translate(0, -0.02, 0);
        b.add(kGuard, this.mats.accent, { angle: 55 });
        // Tapered shin greave
        b.cyl(0.078, 0.062, 0.4, 10, this.mats.primary, 0, -0.2, 0);
        // Sculpted rounded EVA boot (ankle cuff + rounded toe pointing -z + accent sole strip)
        b.cyl(0.074, 0.084, 0.12, 10, this.mats.dark, 0, -0.4, 0);
        const toe = new THREE.CapsuleGeometry(0.068, 0.15, 5, 10);
        toe.rotateX(Math.PI / 2);
        toe.scale(1.06, 0.78, 1);
        toe.translate(0, -0.435, -0.06);
        b.add(toe, this.mats.dark, { angle: 55 });
        b.box(0.115, 0.026, 0.19, this.mats.accent, 0, -0.47, -0.045, { ink: false });
      }, { castShadow: true });
      kneePivot.add(shinMesh);
      hipPivot.add(kneePivot);
      this.hips.add(hipPivot);
      const ankle = new THREE.Group();
      ankle.position.y = -0.40;
      kneePivot.add(ankle);
      return { hip: hipPivot, knee: kneePivot, ankle, toeYaw, thighMesh, shinMesh };
    };
    this.legL = buildLeg(-1);
    this.legR = buildLeg(1);
    this._fallbackParts.thighL.push(this.legL.thighMesh);
    this._fallbackParts.shinL.push(this.legL.shinMesh);
    this._fallbackParts.thighR.push(this.legR.thighMesh);
    this._fallbackParts.shinR.push(this.legR.shinMesh);

    // --- 3. Upper Body (torso + curved armor + NMS Exo-Backpack + live thrusters + diegetic bars + shoulder scanner)
    this.upperBody = new THREE.Group();
    this.upperBody.position.y = 0.1;
    const torsoMesh = makePart((b) => {
      const chest = new THREE.CylinderGeometry(0.225, 0.172, 0.46, 14);
      chest.scale(1.05, 1, 0.7);
      chest.translate(0, 0.23, 0);
      b.add(chest, this.mats.primary, { angle: 50 });
      // Curved front cuirass armor plate facing -z
      const frontPlate = new THREE.CylinderGeometry(0.23, 0.205, 0.2, 12, 1, false, Math.PI * 0.66, Math.PI * 0.68);
      frontPlate.scale(1.05, 1, 0.74);
      frontPlate.translate(0, 0.3, -0.01);
      b.add(frontPlate, this.mats.accent, { angle: 55 });
      // Armored collar ring
      b.cyl(0.105, 0.122, 0.065, 12, this.mats.dark, 0, 0.475, 0);

      // No Man's Sky style Sculpted Back-Mounted Exo-Pack (+z is behind the character!)
      b.box(0.32, 0.42, 0.17, this.mats.dark, 0, 0.27, 0.21);
      b.box(0.24, 0.28, 0.06, this.mats.primary, 0, 0.3, 0.305);
      // Angled aero thruster wings + beveled top cowling
      b.box(0.36, 0.07, 0.16, this.mats.accent, 0, 0.46, 0.2);
      for (const s of [-1, 1]) {
        b.box(0.08, 0.26, 0.11, this.mats.primary, s * 0.195, 0.27, 0.22, { rotZ: s * 0.18 });
        b.cyl(0.055, 0.078, 0.16, 10, this.mats.dark, s * 0.125, 0.06, 0.24, { rotX: 0.22, rotZ: s * 0.14 });
        b.cyl(0.074, 0.074, 0.03, 10, this.mats.accent, s * 0.135, 0.0, 0.26, { rotX: 0.22, rotZ: s * 0.14, ink: false });
      }
    }, { castShadow: true });
    this.upperBody.add(torsoMesh);
    this._fallbackParts.torso.push(torsoMesh);

    // Glowing central Exo-Pack reactor halo (layer 1 -> cleanly centered between outboard flank bars!)
    const packRing = new THREE.Mesh(new THREE.TorusGeometry(0.076, 0.014, 6, 18), this.mats.visorGlow);
    packRing.position.set(0, 0.3, 0.345);
    packRing.layers.set(1);
    this.upperBody.add(packRing);
    this._fallbackParts.torso.push(packRing);

    // Glowing chest telemetry core (layer 1)
    const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.042, 0), this.mats.visorGlow);
    chestCore.position.set(0, 0.32, -0.18);
    chestCore.scale.set(1.2, 0.9, 0.45);
    chestCore.layers.set(1);
    this.upperBody.add(chestCore);
    this._fallbackParts.torso.push(chestCore);

    // Diegetic backpack status spine bars mounted outboard at x = ±0.142 (zero overlap with center halo!)
    const barBgGeo = new THREE.BoxGeometry(0.032, 0.22, 0.022);
    const barFillGeo = new THREE.BoxGeometry(0.022, 0.2, 0.026);
    barFillGeo.translate(0, 0.1, 0);
    this._barBgs = [];
    for (const sx of [-0.142, 0.142]) {
      const bg = new THREE.Mesh(barBgGeo, this.mats.dark);
      bg.position.set(sx, 0.3, 0.312);
      this.upperBody.add(bg);
      this._barBgs.push(bg);
    }
    this.fuelBarMesh = new THREE.Mesh(barFillGeo, this.mats.fuelBar);
    this.fuelBarMesh.position.set(-0.142, 0.2, 0.32);
    this.fuelBarMesh.layers.set(1);
    this.shieldBarMesh = new THREE.Mesh(barFillGeo, this.mats.shieldBar);
    this.shieldBarMesh.position.set(0.142, 0.2, 0.32);
    this.shieldBarMesh.layers.set(1);
    this.upperBody.add(this.fuelBarMesh, this.shieldBarMesh);

    // Live twin jetpack flame cones (layer 1 -> clean bloom!)
    this.jetFlames = new THREE.Group();
    const outerFlameGeo = new THREE.ConeGeometry(0.088, 0.95, 10, 1, true);
    outerFlameGeo.rotateX(Math.PI);
    outerFlameGeo.translate(0, -0.475, 0);
    const innerFlameGeo = new THREE.ConeGeometry(0.045, 0.62, 8, 1, true);
    innerFlameGeo.rotateX(Math.PI);
    innerFlameGeo.translate(0, -0.31, 0);
    for (const s of [-1, 1]) {
      const pod = new THREE.Group();
      pod.position.set(s * 0.135, -0.01, 0.265);
      pod.rotation.set(0.24, 0, s * 0.14);
      const oM = new THREE.Mesh(outerFlameGeo, this.mats.flameOuter);
      const iM = new THREE.Mesh(innerFlameGeo, this.mats.flameInner);
      oM.layers.set(1);
      iM.layers.set(1);
      pod.add(oM, iM);
      this.jetFlames.add(pod);
    }
    this.jetFlames.visible = false;
    this.upperBody.add(this.jetFlames);

    // Signature No Man's Sky Shoulder-Mounted Analysis Scanner Arm (left shoulder, deploys on ADS/Radar!)
    this.scannerPivot = new THREE.Group();
    this.scannerPivot.position.set(-0.22, 0.47, 0.12);
    const scanArm = makePart((b) => {
      b.cyl(0.018, 0.022, 0.24, 8, this.mats.dark, 0, 0.12, 0);
      b.cyl(0.068, 0.048, 0.04, 10, this.mats.accent, 0, 0.25, -0.02, { rotX: Math.PI / 2 });
    });
    const scanEye = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 6), this.mats.scanGlow);
    scanEye.position.set(0, 0.25, -0.045);
    scanEye.layers.set(1);
    this.scannerPivot.add(scanArm, scanEye);
    this.scannerPivot.rotation.x = 1.25; // folded neatly back when stowed
    this.upperBody.add(this.scannerPivot);
    this._scanDeploy = 0;

    // --- 4. Sculpted Sci-Fi Surveyor Helmet (pivots smoothly with aim!)
    this.head = new THREE.Group();
    this.head.position.y = 0.51;
    const helmMesh = makePart((b) => {
      const dome = new THREE.SphereGeometry(0.142, 14, 10);
      dome.scale(0.96, 1.06, 1.08);
      dome.translate(0, 0.13, 0);
      b.add(dome, this.mats.primary, { angle: 65 });
      // Armored brow ridge, chin rebreather (-z), AND sculpted occipital spine vent (+z back of helmet!)
      b.box(0.22, 0.042, 0.12, this.mats.accent, 0, 0.215, -0.075, { rotX: 0.22 });
      b.box(0.14, 0.065, 0.09, this.mats.dark, 0, 0.055, -0.115, { rotX: -0.2 });
      b.box(0.068, 0.16, 0.065, this.mats.dark, 0, 0.155, 0.128, { rotX: 0.18 });
      b.box(0.15, 0.048, 0.055, this.mats.accent, 0, 0.065, 0.122, { rotX: -0.14 });
      // Twin swept telemetry antennae
      b.cyl(0.008, 0.012, 0.18, 6, this.mats.dark, -0.135, 0.22, 0.04, { rotX: 0.35, rotZ: 0.22, ink: false });
      b.cyl(0.007, 0.01, 0.12, 6, this.mats.accent, 0.135, 0.2, 0.05, { rotX: 0.32, rotZ: -0.22, ink: false });
    }, { castShadow: true });
    // Slim glowing nape telemetry bar on helmet back (layer 1 -> sleek 3rd-person focal detail!)
    const napeGlow = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.018, 0.016), this.mats.visorGlow);
    napeGlow.position.set(0, 0.07, 0.152);
    napeGlow.layers.set(1);
    this.head.add(napeGlow);
    // Glowing holographic wrap-around helmet visor (layer 1 -> clean HDR bloom!)
    const visorGeo = new THREE.SphereGeometry(0.136, 14, 10, Math.PI * 0.65, Math.PI * 0.7, Math.PI * 0.26, Math.PI * 0.42);
    visorGeo.scale(0.98, 1.04, 1.12);
    const visorMesh = new THREE.Mesh(visorGeo, this.mats.visorGlow);
    visorMesh.position.set(0, 0.13, -0.012);
    visorMesh.layers.set(1);
    this.head.add(helmMesh, visorMesh);
    this._fallbackParts.head.push(helmMesh, visorMesh, napeGlow);
    this.upperBody.add(this.head);

    // --- 5. Articulated Arms + Right-Hand Weapon Socket (zero floating tools in 3rd-person!)
    const buildArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.255, 0.4, 0);
      const upperMesh = makePart((b) => {
        // Curved EVA shoulder pauldron
        const pld = new THREE.SphereGeometry(0.105, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.65);
        pld.scale(1.15, 0.9, 1.05);
        pld.rotateZ(side * -0.45);
        pld.translate(0, 0.02, 0);
        b.add(pld, this.mats.accent, { angle: 60 });
        b.cyl(0.066, 0.056, 0.28, 10, this.mats.primary, 0, -0.14, 0);
      }, { castShadow: true });
      shoulder.add(upperMesh);

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.28, 0);
      const foreMesh = makePart((b) => {
        const eBall = new THREE.SphereGeometry(0.058, 8, 6);
        b.add(eBall, this.mats.dark, { ink: false });
        b.cyl(0.056, 0.046, 0.27, 10, this.mats.primary, 0, -0.135, 0);
        b.cyl(0.054, 0.054, 0.04, 10, this.mats.accent, 0, -0.24, 0, { ink: false });
        const glove = new THREE.SphereGeometry(0.052, 8, 6);
        glove.scale(0.95, 1.1, 1.15);
        glove.translate(0, -0.29, -0.015);
        b.add(glove, this.mats.dark, { ink: false });
      }, { castShadow: true });
      elbow.add(foreMesh);

      const wrist = new THREE.Group();
      wrist.position.y = -0.258;
      elbow.add(wrist);
      const handSocket = new THREE.Group();
      handSocket.position.y = -0.062;
      // Orient handSocket so a tool built pointing -z points forward when arm raises!
      handSocket.rotation.x = -Math.PI / 2;
      wrist.add(handSocket);

      shoulder.add(elbow);
      this.upperBody.add(shoulder);
      return { shoulder, elbow, wrist, handSocket, upperMesh, foreMesh };
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);
    // Glowing wrist holo-pad on left forearm
    const pad3p = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 0.018), this.mats.visorGlow);
    pad3p.position.set(-0.045, -0.2, -0.02);
    pad3p.layers.set(1);
    this.armL.elbow.add(pad3p);
    this._fallbackParts.armL.push(this.armL.upperMesh, this.armL.foreMesh, pad3p);
    this._fallbackParts.armR.push(this.armR.upperMesh, this.armR.foreMesh);

    this.hips.add(this.upperBody);

    // First-person sculpted gloved arms + forearms (mounted inside Gear.hand!)
    this.fpArms = buildFirstPersonArms(this.mats);

    this.bodyYaw = 0;
    this._forward = 1;
    this._strafe = 0;
    this._moveBlend = 0;
    this._airBlend = 0;
    this._slideBlend = 0;
    this._aimBlend = 0;
    this._scanPing = 0;
    this._recoil = 0;

    scene?.add(this.root);

    // Defer fetching the sculpted Exo-Suit GLB until third-person view, photo mode,
    // or a first-person tool needs suit_fp_arms; procedural fallback meshes cover the meantime.
    this._glbUrl = glbUrl;
    this._glbPromise = null;
  }

  ensureGLBLoaded() {
    if (this.glbLoaded) return Promise.resolve(true);
    if (this._glbPromise) return this._glbPromise;
    if (!this._glbUrl || typeof fetch !== 'function' || typeof window === 'undefined') {
      return Promise.resolve(false);
    }
    this._glbPromise = loadGLB(this._glbUrl, this._glbOpts())
      .then((res) => this._mountGLBParts(res.parts))
      .catch((err) => {
        // Keep the settled promise: update() runs every frame. A permanently
        // unavailable model retains the procedural suit until a full reload.
        console.warn('Exo-Suit GLB unavailable; using procedural suit:', err);
        return false;
      });
    return this._glbPromise;
  }

  _glbOpts() {
    return {
      materialMap: (name) => {
        const slot = name.slice('suit_'.length);
        if (slot === 'visor') return { material: this.mats.visorGlow, layer: 1 };
        return { material: Object.hasOwn(this.mats, slot) ? this.mats[slot] : this.mats.primary };
      },
    };
  }

  /** Synchronously parse & mount an already-loaded GLB ArrayBuffer (used by tests or custom rigs). */
  loadFromBuffer(buffer) {
    const res = parseGLB(buffer, this._glbOpts());
    return this._mountGLBParts(res.parts);
  }

  _mountGLBParts(parts) {
    // An older, cached rigid-arm GLB cannot articulate at the new joints.
    // Keep the working procedural body intact if any attachments are absent.
    const mounts = {
      hips: this.hips, torso: this.upperBody, backpack: this.upperBody, head: this.head,
      thighL: this.legL.hip, thighR: this.legR.hip, shinL: this.legL.knee, shinR: this.legR.knee,
      bootL: this.legL.ankle, bootR: this.legR.ankle,
      armL: this.armL.shoulder, armR: this.armR.shoulder,
      forearmL: this.armL.elbow, forearmR: this.armR.elbow,
      handL: this.armL.wrist, handR: this.armR.wrist, fp_arms: this.fpArms,
    };
    if (!parts || !Object.keys(mounts).every((key) => parts['suit_' + key]?.children.length)) return false;
    if (this.glbLoaded) return true;
    this._repaint = batchSuit(parts, this.mats);
    for (const list of Object.values(this._fallbackParts)) for (const m of list) m.visible = false;
    for (const child of this.fpArms.children) child.visible = false;
    for (const [key, pivot] of Object.entries(mounts)) pivot.add(parts['suit_' + key]);
    parts.suit_backpack.position.set(0, 0.28, 0.13);
    this.head.position.y = 0.536;
    this.armL.shoulder.position.x = -0.236;
    this.armR.shoulder.position.x = 0.236;
    this.legL.hip.position.x = -0.110;
    this.legR.hip.position.x = 0.110;
    this.fpArms.userData.glb = parts.suit_fp_arms;
    this.bracer = wristDial(this.mats);
    this.fpArms.add(this.bracer.dial);
    for (const side of [-1, 1]) {
      const i = side < 0 ? 0 : 1;
      this.jetFlames.children[i].position.set(side * 0.178, 0.036, 0.250);
      this._barBgs[i].position.set(side * 0.115, 0.30, 0.302);
      this._barBgs[i].scale.x = 0.77;
      const bar = i ? this.shieldBarMesh : this.fuelBarMesh;
      bar.position.set(side * 0.115, 0.20, 0.309);
      bar.scale.x = 0.57;
    }
    this.scannerPivot.position.set(0.159, 0.462, 0.213);
    this.scannerPivot.scale.setScalar(0.78);
    this.glbLoaded = true;
    return true;
  }

  setPreset(id) {
    if (!SUIT_PRESETS[id]) return false;
    this.presetId = id;
    const p = SUIT_PRESETS[id];
    this.mats.primary.color.setHex(p.primary);
    this.mats.dark.color.setHex(p.dark);
    this.mats.accent.color.setHex(p.accent);
    this.mats.visorGlow.color.setHex(p.visor);
    this._repaint?.();
    return true;
  }

  triggerScanPulse() {
    this._scanPing = 2.4;
  }

  // Updates full-body skeletal pose, backpack VFX, diegetic bars, and 1st/3rd-person visibility.
  update(dt, t, {
    controls,
    thirdPerson = false,
    visible = true,
    tool = null,
    ads = false,
    recoil = 0,
    shieldFrac = 1,
    fuelFrac = 1,
    scanning = false,
    meleeProgress = 0,
    ventHand = 0,
  } = {}) {
    if (!controls) return;
    const onFoot = controls.mode === 'walk' || controls.mode === 'eva';
    const showWhole = visible && onFoot && thirdPerson;
    // In 1st-person walk, keep hips + legs visible so looking down shows your actual Exo-Suit boots & legs!
    const showLowerFp = visible && controls.mode === 'walk' && !thirdPerson;

    this.root.visible = showWhole || showLowerFp;
    this.upperBody.visible = showWhole;
    this.fpArms.visible = visible && controls.mode === 'walk' && !thirdPerson && (Boolean(tool) || meleeProgress > 0);

    if ((showWhole || this.fpArms.visible) && !this.glbLoaded && !this._glbPromise) {
      this.ensureGLBLoaded();
    }

    if (!this.root.visible) return;

    const isEva = controls.mode === 'eva';
    const vx = controls.vel.x, vz = controls.vel.z;
    const hSpeed = Math.hypot(vx, vz);
    const moving = hSpeed > 0.22;
    const aiming = Boolean(tool) || ads || isEva || controls.jetting || controls.dashTimer > 0;

    // Smooth character facing: snaps toward camera yaw when aiming/firing/jetting/1st-person;
    // turns fluidly into movement direction when strolling in 3rd-person!
    let targetYaw = controls.yaw;
    if (thirdPerson && !aiming && moving) {
      targetYaw = Math.atan2(-vx, -vz);
    }
    this.bodyYaw += angleDiff(this.bodyYaw, targetYaw) * (1 - Math.exp(-(aiming || !thirdPerson ? 18 : 10) * dt));

    this.root.position.copy(controls.pos);
    if (isEva) this.root.position.y -= 1.05; // center body around EVA camera pivot
    // In 1st-person walk, nudge lower body 0.14m back so looking straight down shows crisp boots/knees without belt clipping!
    if (showLowerFp) {
      this.root.position.x += Math.sin(this.bodyYaw) * 0.14;
      this.root.position.z += Math.cos(this.bodyYaw) * 0.14;
    }
    this.root.rotation.set(0, this.bodyYaw, 0);

    // Blend locomotion weights smoothly
    this._moveBlend = damp(this._moveBlend, moving && controls.grounded && !controls.sliding && !isEva ? clamp(hSpeed / 5.5, 0, 1.35) : 0, 10, dt);
    this._airBlend = damp(this._airBlend, (!controls.grounded || isEva) && !controls.slamming ? 1 : 0, 9, dt);
    this._slideBlend = damp(this._slideBlend, controls.sliding ? 1 : 0, 14, dt);
    this._aimBlend = damp(this._aimBlend, tool ? 1 : 0, 14, dt);
    this._recoil = damp(this._recoil, recoil, 16, dt);

    // Walking with a weapon leaves the body facing the camera heading.
    // Resolve the travel vector in that frame so a strafe opens the stance
    // and reversing direction sends the lifted boot backwards.
    if (moving) {
      const sy = Math.sin(this.bodyYaw), cy = Math.cos(this.bodyYaw);
      this._forward = damp(this._forward, -(vx * sy + vz * cy) / hSpeed, 18, dt);
      this._strafe = damp(this._strafe, (vx * cy - vz * sy) / hSpeed, 18, dt);
    }
    // The sound and both feet share the Controls heel-strike clock.
    // A lateral stride leaves the ground sooner to avoid crossing the legs.
    const stride = clamp(this._moveBlend * 2.2, 0, 1);
    const phase = (controls.stepPhase ?? 0) % 2;
    const length = stepLength(hSpeed);
    const reach = 0.34 - 0.216 * Math.abs(this._strafe);
    const stance = 2 * reach / length;
    footPath(this.legL, phase, length, stance, reach);
    footPath(this.legR, (phase + 1) % 2, length, stance, reach);
    const airborne = Math.max(0, phase % 1 - stance);
    const bounce = Math.sin(Math.PI * airborne / (1 - stance)) ** 2;
    const walkBob = (0.13 * (1 - stance) * bounce - 0.060) * stride;
    const breath = Math.sin(t * 1.9) * 0.004;
    this.hips.position.y = 0.958 + walkBob + breath - this._slideBlend * 0.42;
    this.hips.rotation.x = controls.slamming ? -0.78 : this._slideBlend * 0.62 - this._airBlend * 0.14 - (isEva ? controls.pitch * 0.25 : 0);
    this.hips.rotation.z = clamp(angleDiff(this.bodyYaw, targetYaw) * 0.18, -0.2, 0.2) + (controls.exoRoll || 0) * 1.4;

    if (controls.slamming) {
      this.legL.hip.rotation.set(0.65, this.legL.toeYaw, 0);
      this.legL.knee.rotation.x = -1.15;
      this.legR.hip.rotation.set(-0.35, this.legR.toeYaw, 0);
      this.legR.knee.rotation.x = -0.6;
      this.legL.ankle.rotation.set(0, 0, 0);
      this.legR.ankle.rotation.set(0, 0, 0);
    } else {
      inverseHips.copy(this.hips.quaternion).invert();
      stepLeg(this.legL, 1, this, stride, t);
      stepLeg(this.legR, -1, this, stride, t);
    }

    // Upper torso twist & lean
    const aimDelta = clamp(angleDiff(this.bodyYaw, controls.yaw), -0.85, 0.85);
    this.upperBody.rotation.y = aimDelta * (0.35 + this._aimBlend * 0.45);
    this.upperBody.rotation.x = -Math.min(0.18, this._moveBlend * 0.12) - this._slideBlend * 0.38;

    // Helmet tracks camera pitch & remaining yaw
    this.head.rotation.y = aimDelta * (0.65 - this._aimBlend * 0.45);
    this.head.rotation.x = clamp(controls.pitch * 0.72, -0.58, 0.68);

    // Start from an absolute resting pose, then blend the two grip targets
    // over it. Repeated updates with dt=0 must never accumulate rotations.
    // The left arm trails the left foot, including when backing up.
    const counter = (this.legR.travel - this.legL.travel) / (2 * reach);
    const swing = counter * this._forward * 0.49 * Math.min(1.1, this._moveBlend) * (1 - this._airBlend);
    const air = this._airBlend;
    this.armR.wrist.quaternion.identity();
    this.armL.wrist.quaternion.identity();
    if (controls.slamming) {
      this.armR.shoulder.rotation.set(1.65, 0, -0.25);
      this.armR.elbow.rotation.set(0.45, 0, 0);
      this.armL.shoulder.rotation.set(-0.65, 0, 0.55);
      this.armL.elbow.rotation.set(0.65, 0, 0);
    } else {
      this.armR.shoulder.rotation.set(-swing - air * 0.18, 0, 0.11 + air * 0.22);
      this.armR.elbow.rotation.set(0.22 + Math.max(0, -swing) * 0.64, 0, 0);
      this.armL.shoulder.rotation.set(swing - air * 0.18, 0, -0.11 - air * 0.22);
      this.armL.elbow.rotation.set(0.22 + Math.max(0, swing) * 0.64, 0, 0);
      if (showWhole && this._aimBlend > 0.001) {
        braceTool(this, aimDelta, controls.pitch, controls.adsZoom ?? (ads ? 1 : 0));
      }
      if (meleeProgress > 0) {
        const punch = Math.sin(clamp(meleeProgress, 0, 1) * Math.PI);
        this.armL.shoulder.rotation.set(1.35 * punch, 0.45 * punch, -0.35 * punch);
        this.armL.elbow.rotation.set(0.35 * (1 - punch), 0, 0);
      }
    }

    // Live twin backpack thruster flames (jetpack, Exo-Dash, or EVA thrust!)
    const thrustAmt = controls.dashTimer > 0
      ? 1.55
      : controls.jetting
        ? 1.05
        : isEva && (controls.evaThrust || 0) > 0.05
          ? 0.65 * controls.evaThrust
          : 0;
    this.jetFlames.visible = showWhole && thrustAmt > 0.01;
    if (this.jetFlames.visible) {
      const flick = 0.86 + Math.sin(t * 48) * 0.14;
      this.jetFlames.scale.set(0.9 + thrustAmt * 0.15, thrustAmt * flick, 0.9 + thrustAmt * 0.15);
      this.mats.flameOuter.color.setHex(controls.dashTimer > 0 ? 0xffd268 : 0x7ef6ff);
    }

    // Diegetic backpack Fuel & Shield status spine bars
    const fClamp = clamp(fuelFrac, 0.04, 1);
    const sClamp = clamp(shieldFrac, 0.04, 1);
    this.bracer?.update(fuelFrac, shieldFrac);
    this.fuelBarMesh.scale.y = fClamp;
    this.mats.fuelBar.color.setHex(fClamp < 0.25 ? 0xffaa44 : 0x8ef4ff);
    this.shieldBarMesh.scale.y = sClamp;
    this.mats.shieldBar.color.setHex(sClamp < 0.35 ? 0xff5a6e : 0x7fffe0);

    // Shoulder Analysis Scanner unfolds & glows on ADS, biometric scanning, or Q radar ping!
    if (this._scanPing > 0) this._scanPing = Math.max(0, this._scanPing - dt);
    const wantScan = ads || scanning || this._scanPing > 0;
    this._scanDeploy = damp(this._scanDeploy, wantScan ? 1 : 0, 10, dt);
    this.scannerPivot.rotation.x = (this.glbLoaded ? 0.86 : 1.25) * (1 - this._scanDeploy);
    this.scannerPivot.rotation.z = this.glbLoaded ? -0.25 : 0;
    this.scannerPivot.rotation.y = wantScan ? Math.sin(t * 4.5) * 0.32 : 0;
    this.mats.scanGlow.opacity = 0.4 + this._scanDeploy * 0.55;

    // First-person left bracing hand: shifts closer during ADS, operates vent latch/shroud,
    // and drives the kinetic gauntlet strike pulse during Exo-Melee.
    if (this.fpArms.visible) {
      const m = clamp(meleeProgress, 0, 1);
      if (m > 0) {
        const wind = m < 0.22 ? -m / 0.22 : 0;
        const thrust = m >= 0.22 && m < 0.56
          ? Math.sin(((m - 0.22) / 0.34) * Math.PI)
          : (m >= 0.56 ? (1 - (m - 0.56) / 0.44) * 0.12 : 0);
        this.fpArms.position.set(0.11 * thrust - 0.04 * wind, 0.05 * thrust - 0.025 * wind, -0.24 * thrust + 0.05 * wind);
        this.fpArms.rotation.set(0.18 * thrust, -0.34 * thrust, -0.42 * thrust + 0.12 * wind);
      } else {
        this.fpArms.position.set(0, 0, 0);
        this.fpArms.rotation.set(0, 0, 0);
      }
      if (this.fpArms.userData?.left) {
        const vh = clamp(ventHand, 0, 1);
        this.fpArms.userData.left.position.set(
          (ads ? 0.03 : 0) + vh * 0.055,
          (ads ? 0.015 : 0) + vh * 0.068,
          (ads ? 0.02 : 0) - vh * 0.045,
        );
        this.fpArms.userData.left.rotation.set(vh * 0.24, vh * 0.18, -vh * 0.32);
      }
    }
  }
}

// One painted mesh per joint. Keep a list of the colour ranges so changing
// livery only repaints the buffers. Glass and lights use separate materials.
function batchSuit(parts, mats) {
  const paint = mats.primary.clone();
  paint.color.setHex(0xffffff);
  paint.vertexColors = true;
  const batches = [];
  for (const part of Object.values(parts)) {
    const pieces = part.children.filter((m) => m.isMesh && m.material !== mats.visorGlow && m.material !== mats.lens);
    if (pieces.length < 2) continue;
    const spans = [];
    let offset = 0;
    for (const { geometry: geo, material } of pieces) {
      const end = offset + geo.attributes.position.count;
      spans.push({ start: offset, end, color: material.color });
      offset = end;
      geo.deleteAttribute('uv');
    }
    const geometry = mergeGeometries(pieces.map((m) => m.geometry));
    if (!geometry) continue;
    const colors = new THREE.BufferAttribute(new Float32Array(offset * 3), 3);
    geometry.setAttribute('color', colors);
    const merged = new THREE.Mesh(geometry, paint);
    merged.castShadow = part !== parts.suit_fp_arms;
    for (const m of pieces) {
      part.remove(m);
      m.geometry.dispose();
    }
    part.add(merged);
    batches.push({ colors, spans });
  }
  const repaint = () => {
    for (const { colors, spans } of batches) {
      for (const { start, end, color } of spans) {
        for (let i = start; i < end; i++) colors.setXYZ(i, color.r, color.g, color.b);
      }
      colors.needsUpdate = true;
    }
  };
  repaint();
  return repaint;
}

// A smoked wraparound faceplate with a reflected band of sky. The glints
// sweep over its curved surface as the head tracks a passing target.
function visorLens(tint) {
  return new THREE.ShaderMaterial({
    uniforms: { tint: { value: tint } },
    vertexShader: `
      varying vec3 facing, eye;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        // A continuous optical surface across the beveled shell edges.
        facing = normalMatrix * vec3(position.x * 1.3, (position.y - 0.13) * 1.06, position.z);
        eye = -p.xyz;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      uniform vec3 tint;
      varying vec3 facing, eye;
      void main() {
        vec3 n = normalize(facing), v = normalize(eye);
        vec3 r = reflect(-v, n);
        float t = r.y + r.x * 0.11;
        vec3 c = vec3(0.014, 0.010, 0.045) + tint * mix(0.048, 0.37, smoothstep(0.04, 0.83, t));
        c += tint * 0.20 * smoothstep(0.02, 0.05, t);
        c += vec3(0.56, 0.17, 0.037) * (1.0 - smoothstep(0.012, 0.051, abs(t + 0.035)));
        float x = r.x - t * 0.34;
        float streak = (1.0 - smoothstep(0.035, 0.054, abs(x + 0.48)))
          + 0.7 * (1.0 - smoothstep(0.008, 0.025, abs(x + 0.36)));
        c += vec3(0.74, 0.85, 0.92) * streak * smoothstep(0.08, 0.55, t);
        c += tint * 0.45 * (1.0 - smoothstep(0.28, 0.54, dot(v, n)));
        gl_FragColor = vec4(c, 0.0);
        #include <colorspace_fragment>
      }`,
  });
}

// The arcs on the bracer repeat the backpack fuel and shield indicators.
// Their geometry never changes, only the number of lit segments.
const MARKS = 24;
function wristDial(mats) {
  const dial = new THREE.Group();
  const up = new THREE.Vector3(0.32, 0.233, -0.391).normalize();
  const right = up.clone().cross(new THREE.Vector3(-0.16, 0.72, 0.67)).normalize();
  const normal = right.clone().cross(up);
  dial.position.set(-0.05, -0.076, -0.123).addScaledVector(up, -0.121).addScaledVector(normal, 0.054);
  dial.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal));
  const b = new Builder();
  const flat = { rotX: Math.PI / 2, ink: false };
  b.cyl(0.048, 0.051, 0.018, 12, mats.ink, 0, 0, 0, flat);
  b.cyl(0.044, 0.047, 0.009, 12, mats.safety, 0, 0, 0.012, flat);
  b.cyl(0.039, 0.040, 0.006, 24, mats.ink, 0, 0, 0.016, flat);
  // The same rising sun as the back of the pack.
  b.cyl(0.015, 0.015, 0.002, 16, mats.safety, 0, 0.003, 0.020, flat);
  b.box(0.046, 0.006, 0.003, mats.ink, 0, -0.004, 0.021, { ink: false });
  b.box(0.030, 0.004, 0.003, mats.primary, 0, -0.012, 0.021, { ink: false });
  b.finish(dial);
  const arc = (material, dir) => {
    const geo = new THREE.RingGeometry(0.025, 0.033, MARKS, 1, -Math.PI / 2 + 0.19, Math.PI - 0.38);
    const mesh = new THREE.Mesh(geo, material);
    mesh.scale.x = dir;
    mesh.position.z = 0.020;
    mesh.layers.set(1);
    dial.add(mesh);
    return geo;
  };
  const fuel = arc(mats.fuelBar, -1), shield = arc(mats.shieldBar, 1);
  return {
    dial,
    update(f, s) {
      fuel.setDrawRange(0, 6 * Math.ceil(clamp(f, 0, 1) * MARKS));
      shield.setDrawRange(0, 6 * Math.ceil(clamp(s, 0, 1) * MARKS));
    },
  };
}

const target = new THREE.Vector3(), pole = new THREE.Vector3(), joint = new THREE.Vector3();
const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
const basis = new THREE.Matrix4(), angles = new THREE.Euler();
const upper = new THREE.Quaternion(), lower = new THREE.Quaternion(), hand = new THREE.Quaternion();
const aim = new THREE.Quaternion(), grip = new THREE.Vector3();

// Analytic two-link IK, with the elbow biased down and away from the ribs.
// Both grip targets are in torso space and follow a single weapon transform.
function reach(arm, side, blend) {
  const a = -arm.elbow.position.y, b = -arm.wrist.position.y;
  const left = side < 0;
  hand.setFromEuler(angles.set(Math.PI / 2, 0, left ? 0.96 : 0, 'ZXY')).premultiply(aim);
  target.set(left ? -0.066 : 0, left ? 0.015 : 0, left ? -0.19 : 0)
    .applyQuaternion(aim).add(grip).sub(arm.shoulder.position);
  target.sub(y.copy(arm.handSocket.position).applyQuaternion(hand));
  const distance = clamp(target.length(), Math.abs(a - b) + 0.001, a + b - 0.001);
  target.normalize();
  const along = (distance * distance + a * a - b * b) / (2 * distance);
  pole.set(side * 0.72, -1, 0.04).applyQuaternion(aim);
  pole.addScaledVector(target, -target.dot(pole)).normalize();
  joint.copy(target).multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)));
  x.crossVectors(pole, target).normalize();
  y.copy(joint).normalize().negate();
  upper.setFromRotationMatrix(basis.makeBasis(x, y, z.crossVectors(x, y)));
  y.copy(joint).addScaledVector(target, -distance).normalize();
  lower.setFromRotationMatrix(basis.makeBasis(x, y, z.crossVectors(x, y)));
  arm.shoulder.quaternion.slerp(upper, blend);
  arm.elbow.quaternion.slerp(upper.invert().multiply(lower), blend);
  arm.wrist.quaternion.slerp(lower.invert().multiply(hand), blend);
}

function braceTool(rig, yaw, pitch, brace) {
  const kick = rig._recoil;
  aim.multiplyQuaternions(rig.hips.quaternion, rig.upperBody.quaternion).invert()
    .multiply(hand.setFromEuler(angles.set(clamp(pitch, -0.85, 0.95) + kick * 0.1, yaw, 0, 'YXZ')));
  grip.set(0.107 - 0.059 * brace, -0.106 + 0.129 * brace, -0.303 - 0.024 * brace + kick * 0.045)
    .applyQuaternion(aim);
  grip.y += rig.armR.shoulder.position.y;
  reach(rig.armR, 1, rig._aimBlend);
  reach(rig.armL, -1, rig._aimBlend);
}

const inverseHips = new THREE.Quaternion();
const hipOffset = new THREE.Vector3();

// Travel at exactly the opposite velocity of the moving root during
// contact. A cubic returns the lifted foot with matching toe-off and
// touchdown velocities. Each leg repeats after two steps.
function footPath(leg, phase, length, stance, reach) {
  if (phase <= stance) {
    leg.travel = reach - phase * length;
    leg.lift = 0;
    return;
  }
  const u = (phase - stance) / (2 - stance);
  leg.travel = reach * (2 * u * u * (3 - 2 * u) - 1) - length * (2 - stance) * u * (1 - u) * (1 - 2 * u);
  leg.lift = Math.sin(Math.PI * u);
}

// Solve in level body space so pitching the hips during a slide cannot
// rotate a boot through the floor. The lead leg extends, the other tucks.
function stepLeg(leg, side, rig, stride, t) {
  const a = -leg.knee.position.y, b = -leg.ankle.position.y;
  const slide = rig._slideBlend, air = rig._airBlend * (1 - slide);
  const walk = stride * (1 - slide);
  const run = side * 0.074 * (1 - stride) + leg.travel * stride * rig._forward;
  const reach = run * (1 - slide) + (side > 0 ? 0.68 : 0.08) * slide;
  const across = walk * (clamp(leg.travel * rig._strafe, -0.14, 0.14)
    - 0.107 * side * Math.abs(rig._strafe)) - side * slide * 0.065;
  // Undo the natural toe-out so a planted boot does not shear sideways.
  const sy = Math.sin(leg.toeYaw), cy = Math.cos(leg.toeYaw);
  const forward = reach * cy - across * sy;
  const lateral = across * cy + reach * sy;
  const lift = leg.lift * walk;
  const offset = hipOffset.copy(leg.hip.position).applyQuaternion(rig.hips.quaternion);
  const drop = Math.min(rig.hips.position.y + offset.y - 0.10 - lift * 0.19,
    Math.sqrt((a + b - 0.001) ** 2 - forward ** 2 - lateral ** 2));
  const spread = Math.atan2(lateral, drop) * (1 - air);
  const vertical = Math.hypot(drop, lateral);
  const d = Math.hypot(vertical, forward);
  const hip = Math.atan2(forward, vertical) + Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
  const knee = -Math.acos(clamp((d * d - a * a - b * b) / (2 * a * b), -1, 1));
  const sway = Math.sin(t * 2.8) * 0.08;
  const flex = hip * (1 - air) + air * side * ((side > 0 ? 0.36 : 0.18) + sway);
  leg.hip.rotation.set(flex, leg.toeYaw, spread);
  leg.hip.quaternion.premultiply(inverseHips);
  leg.knee.rotation.x = knee * (1 - air) - air * ((side > 0 ? 0.68 : 0.34) + sway * 0.5);
  leg.ankle.rotation.set((-hip - knee - lift * 0.44) * (1 - air) - air * 0.12, 0, -spread);
}
