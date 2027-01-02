import * as THREE from 'three';
import { Builder } from './builder.js';

// Kestrel's single-seat survey racer. Nose along -Z. A series of octagonal
// bulkheads lets the canopy, nacelles and chines share a faceted profile.
function loft(rows) {
  const vertices = [], faces = [];
  for (const [z, w, top, bottom, x = 0] of rows) {
    const h = (top - bottom) * .32;
    for (const [u, v] of [[-.6, top], [.6, top], [1, top - h], [1, bottom + h],
      [.6, bottom], [-.6, bottom], [-1, bottom + h], [-1, top - h]]) vertices.push(x + w * u, v, z);
  }
  const end = (rows.length - 1) * 8;
  for (let j = 0; j < end; j += 8) {
    for (let i = 0; i < 8; i++) {
      const a = i + j, b = j + (i + 1) % 8;
      faces.push(a, a + 8, b, b, a + 8, b + 8);
    }
  }
  for (let i = 1; i < 7; i++) faces.push(0, i, i + 1, end, end + i + 1, end + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setIndex(faces);
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(vertices.length / 3 * 2), 2));
  g.computeVertexNormals();
  return g;
}

export function makeKite() {
  const craft = new THREE.Group();
  const b = new Builder({ inkColor: 0x251834 });
  const paint = color => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: .62, side: THREE.DoubleSide });
  const white = paint(0xfff5de), orange = paint(0xff4921), dark = paint(0x211f39);
  const alloy = paint(0x696785), yellow = paint(0xffac26);
  const glass = new THREE.MeshStandardMaterial({ color: 0x15315b, flatShading: true, roughness: .21 });
  const ice = new THREE.MeshBasicMaterial({ color: 0xb0fcff });
  const ember = new THREE.MeshBasicMaterial({ color: 0xff593c });
  const shell = (rows, m) => b.add(loft(rows), m, { angle: 34 });
  shell([[-5.5, .18, .025, -.12], [-3, .65, .39, -.32], [-.5, 1.13, .6, -.56],
    [1.7, 1, .59, -.52], [3.3, .56, .32, -.36]], white);
  shell([[-5.6, .14, .055, -.15], [-4.4, .42, .214, -.25]], orange);
  shell([[-4.5, .13, .23, .1], [-2.6, .16, .48, .27]], orange);
  shell([[-4.8, .33, -.08, -.2], [-.4, 1.14, -.08, -.61], [3.45, .54, .13, -.41]], dark);
  shell([[-3.08, .3, .43, .19], [-1.48, .74, 1.13, .26], [.2, .76, 1.09, .34], [.95, .7, .84, .4]], dark);
  shell([[-2.99, .27, .45, .39], [-1.44, .67, 1.19, .5], [.16, .69, 1.14, .54], [.54, .68, .99, .53]], glass);
  shell([[.34, .76, 1.13, .43], [1.32, .78, .96, .3], [3.13, .43, .41, .19]], orange);
  shell([[.63, .27, 1.115, .72], [1.32, .3, 1, .67], [2.8, .24, .56, .38]], white);
  for (const s of [-1, 1]) {
    // Swept wings with a notched trailing edge and paint running across the spar.
    const wing = (a, d, color) => {
      const rib = u => [u, 2.24 - u * .28, .2 - u * .04, -.21 + u * .015, -.47 + u * .58];
      b.add(loft([rib(a), rib(d)]).rotateY(s * Math.PI / 2).scale(1, 1, -s), color);
    };
    wing(.6, 3.4, white);
    wing(3.4, 4.13, orange);
    wing(4.13, 4.31, dark);
    wing(4.31, 5.25, white);
    wing(5.25, 5.53, orange);
    const x = s * 1.64;
    shell([[-1.95, .36, .23, -.26, x], [-.27, .75, .64, -.6, x],
      [2.41, .68, .57, -.53, x], [3.08, .54, .41, -.38, x]], orange);
    shell([[-2, .29, .17, -.19, x], [-1.15, .45, .28, -.32, x]], dark);
    shell([[-1.9, .1, .27, .02, x], [-.23, .31, .705, .17, x], [2.3, .28, .62, .32, x]], white);
    for (let i = 0; i < 5; i++) b.box(.35, .04, .1, dark, x, .71 - i * .006, .18 + .17 * i, { ink: false });
    const fin = loft([[.68, .08, .5, .32], [2.43, .08, 2.13, .2], [3.19, .05, 2.13, .02]]);
    b.add(fin.rotateZ(-s * .35).translate(x, 0, 0), white);
    for (const [y, len, mat] of [[1.95, .86, orange], [1.7, 1.04, dark]]) {
      b.box(.18, .2, len, mat, x + s * y * .365, y, 3.19 - len / 2, { rotZ: -s * .35 });
    }
    for (const [z, radius, len, mat] of [[3, .56, .51, dark], [3.3, .52, .21, alloy],
      [3.52, .47, .31, dark], [3.69, .39, .07, ice]]) {
      b.cyl(radius, radius * .97, len, 12, mat, x, 0, z, { rotX: Math.PI / 2 });
    }
    b.box(.12, .13, 1.88, dark, s * 5.45, -.015, 2.39);
    b.box(.13, .16, .39, s === 1 ? ice : ember, s * 5.45, 0, 1.42);
    b.box(.14, .09, .38, yellow, s * 5.45, .05, 2.38);
    b.box(.12, .125, .86, ice, s * .84, .385, .66);
    b.box(.055, .06, .97, ice, s * .29, 1.184, -.85, { rotX: .03, ink: false });
  }
  b.box(1.1, .56, .3, dark, 0, 0, 3.32);
  b.box(.83, .09, .04, ember, 0, .12, 3.49);
  b.finish(craft);

  const jets = new THREE.Group();
  craft.add(jets);
  jets.position.z = 3.72;
  for (const x of [-1.64, 1.64]) {
    for (const [radius, length, color, opacity] of [[.34, 3.5, 0xffffff, 1], [.5, 6, 0x30eeff, .7], [.69, 9, 0x366aff, .44]]) {
      const jet = new THREE.Mesh(new THREE.ConeGeometry(radius, length, 12),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
      jet.rotation.x = Math.PI / 2;
      jet.position.set(x, 0, length / 2);
      jets.add(jet);
    }
  }

  // Dual pre-allocated wingtip contrail ribbons (world-space, 0 per-frame allocations)
  const TRAIL_SEGS = 22;
  const trailMat = new THREE.MeshBasicMaterial({
    color: 0x8ef4ff,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const makeRibbon = () => {
    const pos = new Float32Array(TRAIL_SEGS * 2 * 3);
    const idx = [];
    for (let i = 0; i < TRAIL_SEGS - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, trailMat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    return { mesh, pos, histX: new Float32Array(TRAIL_SEGS), histY: new Float32Array(TRAIL_SEGS), histZ: new Float32Array(TRAIL_SEGS) };
  };
  const ribbons = [makeRibbon(), makeRibbon()];
  const trailGroup = new THREE.Group();
  trailGroup.add(ribbons[0].mesh, ribbons[1].mesh);
  const tipL = new THREE.Vector3(-5.45, 0, 3.25);
  const tipR = new THREE.Vector3(5.45, 0, 3.25);
  const tmpTip = new THREE.Vector3();
  let trailPrimed = false;

  const trails = {
    group: trailGroup,
    material: trailMat,
    reset() {
      trailPrimed = false;
      ribbons[0].mesh.visible = false;
      ribbons[1].mesh.visible = false;
    },
    update(dt, speed, boosting, overdrive) {
      craft.updateMatrixWorld();
      const dz = Math.max(0.2, speed * Math.max(dt, 0.008));
      const baseHalf = boosting ? 0.24 : overdrive ? 0.2 : 0.12;
      trailMat.color.setHex(overdrive ? 0xffe082 : boosting ? 0x9ef8ff : 0x7be8ff);
      trailMat.opacity = boosting ? 0.62 : overdrive ? 0.54 : 0.34;
      for (let side = 0; side < 2; side++) {
        const rb = ribbons[side];
        rb.mesh.visible = true;
        tmpTip.copy(side === 0 ? tipL : tipR).applyMatrix4(craft.matrixWorld);
        if (!trailPrimed) {
          for (let i = 0; i < TRAIL_SEGS; i++) {
            rb.histX[i] = tmpTip.x;
            rb.histY[i] = tmpTip.y;
            rb.histZ[i] = tmpTip.z + i * 1.1;
          }
        } else {
          for (let i = TRAIL_SEGS - 1; i > 0; i--) {
            rb.histX[i] = rb.histX[i - 1];
            rb.histY[i] = rb.histY[i - 1];
            rb.histZ[i] = rb.histZ[i - 1] + dz;
          }
          rb.histX[0] = tmpTip.x;
          rb.histY[0] = tmpTip.y;
          rb.histZ[0] = tmpTip.z;
        }
        const p = rb.pos;
        for (let i = 0; i < TRAIL_SEGS; i++) {
          const w = baseHalf * (1 - i / (TRAIL_SEGS - 1));
          const k = i * 6;
          p[k] = rb.histX[i] - w;
          p[k + 1] = rb.histY[i];
          p[k + 2] = rb.histZ[i];
          p[k + 3] = rb.histX[i] + w;
          p[k + 4] = rb.histY[i];
          p[k + 5] = rb.histZ[i];
        }
        rb.mesh.geometry.attributes.position.needsUpdate = true;
      }
      trailPrimed = true;
    },
  };

  return { craft, jets, trails };
}
