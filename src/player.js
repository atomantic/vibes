// Playable Exo-Suit Surveyor character rig: full articulated 3rd-person body
// with No Man's Sky style backpack (live jetpack flames, diegetic fuel & shield
// spine bars, deployable shoulder Analysis Scanner), sculpted 1st-person gloved
// hands & forearms gripping held tools (zero floating weapons!), and 5 color
// presets. Pure Three.js with zero runtime dependencies.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { loadGLB, parseGLB } from './glbLoader.js';
import { clamp, damp } from './util.js';

const EXOSUIT_GLB_URL = new URL('./assets/exosuit.glb', import.meta.url).href;

export const SUIT_PRESETS = {
  kestrel: { name: 'Kestrel White', primary: 0xebe6f2, dark: 0x261f38, accent: 0x4cc7b9, visor: 0x7ef6ff },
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
    this._toon = toon;
    this.glbLoaded = false;
    this.presetId = SUIT_PRESETS[preset] ? preset : 'kestrel';
    const p = SUIT_PRESETS[this.presetId];

    // Dedicated reactive toon materials so suit color customization updates live in 0ms!
    const makeMat = (hex) => (toon?.make ? toon.make({ color: hex }) : new THREE.MeshBasicMaterial({ color: hex }));
    this.mats = {
      primary: makeMat(p.primary),
      dark: makeMat(p.dark),
      accent: makeMat(p.accent),
      metal: makeMat(0x7c8296),
      visorGlow: new THREE.MeshBasicMaterial({ color: p.visor, fog: false }),
      flameOuter: new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide }),
      flameInner: new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide }),
      fuelBar: new THREE.MeshBasicMaterial({ color: 0x8ef4ff, fog: false }),
      shieldBar: new THREE.MeshBasicMaterial({ color: 0x7fffe0, fog: false }),
      scanGlow: new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.85, fog: false }),
    };

    this.root = new THREE.Group();
    this.root.name = 'playerRig';

    // --- 1. Hips & Utility Belt (pivot at y = 0.94; local -z is forward to match Controls yaw!)
    this.hips = new THREE.Group();
    this.hips.position.y = 0.94;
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
      hipPivot.rotation.y = side * -0.09; // natural athletic slight toe-out!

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
      return { hip: hipPivot, knee: kneePivot, thighMesh, shinMesh };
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

      const handSocket = new THREE.Group();
      handSocket.position.set(0, -0.31, 0.02);
      // Orient handSocket so a tool built pointing -z points forward when arm raises!
      handSocket.rotation.x = -Math.PI / 2;
      elbow.add(handSocket);

      shoulder.add(elbow);
      this.upperBody.add(shoulder);
      return { shoulder, elbow, handSocket, upperMesh, foreMesh };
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
    this._stride = 0;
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

  _glbOpts({ syncInk = false } = {}) {
    return {
      inkMaterial: this._toon?.ink || null,
      inkAngle: 46,
      syncInk,
      materialMap: (name) => {
        if (name.includes('visor')) return { material: this.mats.visorGlow, layer: 1, ink: false };
        if (name.includes('accent')) return { material: this.mats.accent, layer: 0, ink: true };
        if (name.includes('dark')) return { material: this.mats.dark, layer: 0, ink: true };
        if (name.includes('metal')) return { material: this.mats.metal, layer: 0, ink: true };
        return { material: this.mats.primary, layer: 0, ink: true };
      },
    };
  }

  /** Synchronously parse & mount an already-loaded GLB ArrayBuffer (used by tests or custom rigs). */
  loadFromBuffer(buffer) {
    const res = parseGLB(buffer, this._glbOpts({ syncInk: true }));
    return this._mountGLBParts(res.parts);
  }

  _mountGLBParts(parts) {
    if (!parts || !parts.suit_torso || !parts.suit_head) return false;
    const hideAll = (arr) => { for (const m of arr) if (m) m.visible = false; };
    hideAll(this._fallbackParts.pelvis);
    hideAll(this._fallbackParts.torso);
    hideAll(this._fallbackParts.head);
    hideAll(this._fallbackParts.thighL);
    hideAll(this._fallbackParts.shinL);
    hideAll(this._fallbackParts.thighR);
    hideAll(this._fallbackParts.shinR);
    hideAll(this._fallbackParts.armL);
    hideAll(this._fallbackParts.armR);

    if (parts.suit_hips) this.hips.add(parts.suit_hips);
    if (parts.suit_torso) this.upperBody.add(parts.suit_torso);
    if (parts.suit_backpack) {
      parts.suit_backpack.position.set(0, 0.28, 0.13);
      this.upperBody.add(parts.suit_backpack);
    }
    if (parts.suit_head) {
      this.head.position.set(0, 0.56, 0);
      this.head.add(parts.suit_head);
    }
    if (parts.suit_thighL) this.legL.hip.add(parts.suit_thighL);
    if (parts.suit_shinL) this.legL.knee.add(parts.suit_shinL);
    if (parts.suit_thighR) this.legR.hip.add(parts.suit_thighR);
    if (parts.suit_shinR) this.legR.knee.add(parts.suit_shinR);
    if (parts.suit_armL) this.armL.shoulder.add(parts.suit_armL);
    if (parts.suit_armR) {
      this.armR.shoulder.add(parts.suit_armR);
      // Reparent weapon socket directly into the Blender right glove palm
      this.armR.shoulder.add(this.armR.handSocket);
      this.armR.handSocket.position.set(0.01, -0.60, -0.025);
    }
    if (parts.suit_fp_arms) {
      for (const ch of [...this.fpArms.children]) ch.visible = false;
      this.fpArms.add(parts.suit_fp_arms);
      this.fpArms.userData.glb = parts.suit_fp_arms;
    }

    // Align twin jetpack flame cones with the Blender backpack flared vernier nozzles!
    if (this.jetFlames?.children?.length === 2) {
      const [leftPod, rightPod] = this.jetFlames.children;
      leftPod.position.set(-0.178, 0.03, 0.255);
      rightPod.position.set(0.178, 0.03, 0.255);
    }
    // Align diegetic Fuel & Shield spine bars cleanly outboard on the Blender backpack flanks!
    if (this._barBgs?.length === 2) {
      this._barBgs[0].position.set(-0.125, 0.30, 0.295);
      this._barBgs[1].position.set(0.125, 0.30, 0.295);
    }
    this.fuelBarMesh.position.set(-0.125, 0.20, 0.304);
    this.shieldBarMesh.position.set(0.125, 0.20, 0.304);

    // Align Analysis Scanner arm on right dorsal shoulder collar
    this.scannerPivot.position.set(0.14, 0.52, 0.19);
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
  } = {}) {
    if (!controls) return;
    const onFoot = controls.mode === 'walk' || controls.mode === 'eva';
    const showWhole = visible && onFoot && thirdPerson;
    // In 1st-person walk, keep hips + legs visible so looking down shows your actual Exo-Suit boots & legs!
    const showLowerFp = visible && controls.mode === 'walk' && !thirdPerson;

    this.root.visible = showWhole || showLowerFp;
    this.upperBody.visible = showWhole;
    this.fpArms.visible = visible && controls.mode === 'walk' && !thirdPerson && Boolean(tool);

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

    this._stride += hSpeed * dt * 2.35;
    const s = Math.sin(this._stride);
    const c = Math.cos(this._stride);

    // Hips bounce, slide drop, and slam dive
    const walkBob = Math.abs(c) * 0.048 * Math.min(1, this._moveBlend);
    const breath = Math.sin(t * 1.9) * 0.012;
    this.hips.position.y = 0.94 + walkBob + breath - this._slideBlend * 0.42;
    this.hips.rotation.x = controls.slamming ? -0.78 : this._slideBlend * 0.62 - this._airBlend * 0.14 - (isEva ? controls.pitch * 0.25 : 0);
    this.hips.rotation.z = clamp(angleDiff(this.bodyYaw, targetYaw) * 0.18, -0.2, 0.2) + (controls.exoRoll || 0) * 1.4;

    // Legs procedural IK/kinematics
    if (controls.slamming) {
      this.legL.hip.rotation.x = 0.65;
      this.legL.knee.rotation.x = -1.15;
      this.legR.hip.rotation.x = -0.35;
      this.legR.knee.rotation.x = -0.6;
    } else if (this._slideBlend > 0.1) {
      const sl = this._slideBlend;
      this.legL.hip.rotation.x = 0.95 * sl;
      this.legL.knee.rotation.x = -0.22 * sl;
      this.legR.hip.rotation.x = -0.45 * sl;
      this.legR.knee.rotation.x = -1.35 * sl;
    } else {
      const swing = 0.62 * Math.min(1.2, this._moveBlend);
      const air = this._airBlend;
      const idle = Math.max(0, 1 - this._moveBlend) * (1 - air);
      const hoverSway = Math.sin(t * 2.8) * 0.08 * air;
      // Athletic staggered combat/explorer idle stance (subtle knee flex, never stiff parallel pipes!)
      this.legL.hip.rotation.x = s * swing * (1 - air) + (0.36 + hoverSway) * air + 0.11 * idle;
      this.legL.knee.rotation.x = -Math.max(0, -c) * 0.95 * Math.min(1, this._moveBlend) * (1 - air) - (0.68 + hoverSway * 0.5) * air - 0.15 * idle;
      this.legR.hip.rotation.x = -s * swing * (1 - air) + (-0.18 - hoverSway) * air - 0.06 * idle;
      this.legR.knee.rotation.x = -Math.max(0, c) * 0.95 * Math.min(1, this._moveBlend) * (1 - air) - (0.34 - hoverSway * 0.5) * air - 0.08 * idle;
    }

    // Upper torso twist & lean
    const aimDelta = clamp(angleDiff(this.bodyYaw, controls.yaw), -0.85, 0.85);
    this.upperBody.rotation.y = aimDelta * (0.35 + this._aimBlend * 0.45);
    this.upperBody.rotation.x = -Math.min(0.18, this._moveBlend * 0.12) - this._slideBlend * 0.38;

    // Helmet tracks camera pitch & remaining yaw
    this.head.rotation.y = aimDelta * (0.65 - this._aimBlend * 0.45);
    this.head.rotation.x = clamp(controls.pitch * 0.72, -0.58, 0.68);

    // Arms: swinging on stroll, or full tactical 2-hand / 1-hand weapon aiming when tool drawn!
    this.armR.handSocket.rotation.set(-Math.PI / 2, 0, 0, 'ZXY');
    if (controls.slamming) {
      this.armR.shoulder.rotation.set(1.65, 0, -0.25);
      this.armR.elbow.rotation.x = 0.45;
      this.armL.shoulder.rotation.set(-0.65, 0, 0.55);
      this.armL.elbow.rotation.x = 0.65;
    } else if (this._aimBlend > 0.05) {
      const ab = this._aimBlend;
      const aimPitch = clamp(controls.pitch, -0.85, 0.95);
      const kick = this._recoil * 0.16;
      // The sculpted sleeve is rigid. Both gloves meet at the grip during
      // ADS, with a counter-rotation on the socket to keep the barrel level.
      const rigid = this.armR.handSocket.parent === this.armR.shoulder;
      const brace = controls.adsZoom ?? (ads ? 1 : 0);
      const shoulder = (0.06 + 0.32 * brace) * ab;
      const elbow = rigid ? 0 : 0.14;
      const aim = Math.PI / 2 - elbow + aimPitch + kick;
      this.armR.shoulder.rotation.set(aim * ab, 0, -shoulder);
      this.armR.elbow.rotation.x = elbow * ab;
      this.armR.handSocket.rotation.z = shoulder;
      const support = (aim - 0.04) * brace + (0.45 + aimPitch * 0.4) * (1 - brace);
      this.armL.shoulder.rotation.set(support * ab, 0, (0.12 + 0.26 * brace) * ab);
      this.armL.elbow.rotation.x = (elbow * brace + 0.42 * (1 - brace)) * ab;
    } else {
      const armSwing = 0.52 * Math.min(1.1, this._moveBlend) * (1 - this._airBlend);
      this.armR.shoulder.rotation.set(-s * armSwing - this._airBlend * 0.18, 0, -0.08 - this._airBlend * 0.22);
      this.armR.elbow.rotation.x = 0.22 + Math.max(0, -s) * 0.35 * Math.min(1, this._moveBlend);
      this.armL.shoulder.rotation.set(s * armSwing - this._airBlend * 0.18, 0, 0.08 + this._airBlend * 0.22);
      this.armL.elbow.rotation.x = 0.22 + Math.max(0, s) * 0.35 * Math.min(1, this._moveBlend);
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
    this.fuelBarMesh.scale.y = fClamp;
    this.mats.fuelBar.color.setHex(fClamp < 0.25 ? 0xffaa44 : 0x8ef4ff);
    this.shieldBarMesh.scale.y = sClamp;
    this.mats.shieldBar.color.setHex(sClamp < 0.35 ? 0xff5a6e : 0x7fffe0);

    // Shoulder Analysis Scanner unfolds & glows on ADS, biometric scanning, or Q radar ping!
    if (this._scanPing > 0) this._scanPing = Math.max(0, this._scanPing - dt);
    const wantScan = ads || scanning || this._scanPing > 0;
    this._scanDeploy = damp(this._scanDeploy, wantScan ? 1 : 0, 10, dt);
    this.scannerPivot.rotation.x = 1.25 * (1 - this._scanDeploy);
    this.scannerPivot.rotation.y = wantScan ? Math.sin(t * 4.5) * 0.32 : 0;
    this.mats.scanGlow.opacity = 0.4 + this._scanDeploy * 0.55;

    // First-person left bracing hand shifts closer during ADS!
    if (this.fpArms.visible && this.fpArms.userData?.left) {
      this.fpArms.userData.left.position.set(ads ? 0.03 : 0, ads ? 0.015 : 0, ads ? 0.02 : 0);
    }
  }
}
