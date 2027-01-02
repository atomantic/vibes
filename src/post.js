import * as THREE from 'three';

// Two passes: a normal+depth pass of layer 0 (room, hallway, terrain), then
// the lit scene. A composite pass inks silhouettes and creases, applies
// exposure and a little paper grain, plus zero-cost AAA screen-space juice
// (speed lines & chromatic punch, tactical visor optics, lightning/impact flash,
// damage chromatic pulse, and Photo Mode color-grade presets).
//
// Layer 2 holds veils: frosted glass that hides the ink of whatever is behind
// it. A veil's material only thins the alpha of the normal target (see veil()).
export class ToonPost {
  constructor(renderer, scene, camera, { samples = 4, stencil = false, outlineFar = Infinity } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.outlineFar = outlineFar;

    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { samples, depthBuffer: true, stencilBuffer: stencil });
    this.sceneRT.depthTexture = new THREE.DepthTexture(2, 2, stencil ? THREE.UnsignedInt248Type : THREE.UnsignedIntType);
    if (stencil) this.sceneRT.depthTexture.format = THREE.DepthStencilFormat;
    this.normalRT = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: true });
    this.normalRT.depthTexture = new THREE.DepthTexture(2, 2, THREE.UnsignedIntType);
    this.normalMat = new THREE.MeshNormalMaterial();
    this.veiled = false; // set while there is anything on layer 2 to draw

    this.uniforms = {
      tScene: { value: this.sceneRT.texture },
      tVisibleDepth: { value: this.sceneRT.depthTexture },
      tNormal: { value: this.normalRT.texture },
      tDepth: { value: this.normalRT.depthTexture },
      uTexel: { value: new THREE.Vector2(1 / 2, 1 / 2) },
      uNear: { value: camera.near },
      uFar: { value: camera.far },
      uNormalFar: { value: Number.isFinite(outlineFar) ? Math.min(camera.far, outlineFar) : camera.far },
      uOutline: { value: 0.85 },
      uThickness: { value: 1.2 },
      uExposure: { value: 0 },
      uGrain: { value: 0.02 },
      uTime: { value: 0 },
      uInk: { value: new THREE.Color(0x1d1626) },
      uFade: { value: 0 },
      uFadeColor: { value: new THREE.Color(0xd9c4ef) },
      tBloom: { value: null },
      uBloom: { value: 0.7 },
      uVignette: { value: 0.22 },
      uWake: { value: new THREE.Vector3() }, // eyes: how far shut, how unfocused, how cold (0..1)
      uSpeedFx: { value: 0 }, // radial chromatic punch + stylized speed-lines (0..1)
      uWarp: { value: 0 }, // hyper-warp volumetric star-streak tunnel & prism burst (0..1)
      uOverclock: { value: 0 }, // electrified golden-cyan overclock perimeter pulse (0..1)
      uReflex: { value: 0 }, // Cyberpunk-style Perfect Dash reflex time-dilation optics (0..1)
      uPhase: { value: 0 }, // Split-Fiction Phase Rift / Wormhole prismatic edge refraction (0..1)
      uSingularity: { value: 0 }, // Gravitational lensing rim warp for Wormholes, Kerenzikov & Gravity Wells (0..1)
      uVisor: { value: 0 }, // tactical analysis visor tint & scanlines (0..1)
      uFlash: { value: 0 }, // lightning / slam / lance screen flash (0..1)
      uDamage: { value: 0 }, // shield impact crimson chromatic edge pulse (0..1)
      uCritPulse: { value: 0 }, // critical-shield (<15%) diegetic crimson perimeter heartbeat (0..1)
      uImpactPulse: { value: 0 }, // luminous bloom/exposure punch on Executions, Alchemy & boss breaks (0..1)
      uLastStand: { value: 0 }, // Borderlands-style Last Stand / Second Wind crimson-gold tunnel bleed (0..1)
      uRain: { value: 0 }, // animated screen-space storm rain streaks & visor sheen during Serath squalls/storms (0..1)
      uFilter: { value: 0 }, // Photo Mode preset index (0..4)
      uAtmo: { value: 0 }, // Moebius aerial perspective haze strength (0..1)
      uAtmoColor: { value: new THREE.Color(0xf2c5a8) }, // Moebius horizon wash tint
      uSweep: { value: new THREE.Vector4(0, 0, 0, 0) }, // eye relative to pulse origin, radius
      uRays: { value: new THREE.Matrix4() },
    };
    this._initBloom();

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        #include <packing>
        uniform sampler2D tScene, tNormal, tDepth, tVisibleDepth;
        uniform vec2 uTexel;
        uniform sampler2D tBloom;
        uniform float uBloom, uVignette;
        uniform float uNear, uFar, uNormalFar, uOutline, uThickness, uExposure, uGrain, uTime, uFade;
        uniform float uSpeedFx, uWarp, uOverclock, uReflex, uPhase, uSingularity, uVisor, uFlash, uDamage, uCritPulse, uImpactPulse, uLastStand, uRain, uFilter, uAtmo;
        uniform vec3 uInk, uFadeColor, uWake, uAtmoColor;
        uniform vec4 uSweep;
        uniform mat4 uRays;
        varying vec2 vUv;
        float linDepth(vec2 uv) {
          float z = texture2D(tDepth, uv).r;
          return -perspectiveDepthToViewZ(z, uNear, uNormalFar);
        }
        // Inverse view distance changes linearly across the screen on any flat
        // surface, so its second difference is zero on a plain seen edge-on and
        // only real silhouettes and folds ink.
        float invDepth(vec2 uv) {
          float z = texture2D(tDepth, uv).r;
          return (uNormalFar - z * (uNormalFar - uNear)) / (uNormalFar * uNear);
        }
        float hash21(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }
        vec3 nrm(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }
        void main() {
          vec2 center = vUv - 0.5;
          float rad = length(center);
          vec2 sampleUv = vUv;
          if (uSingularity > 0.01) {
            // Subtle radial gravitational lensing distortion near screen perimeter
            float pinch = sin(rad * 6.28318) * 0.018 * uSingularity * smoothstep(0.08, 0.65, rad);
            sampleUv = clamp(vUv - (rad > 1e-4 ? (center / rad) * pinch : vec2(0.0)), vec2(0.0), vec2(1.0));
          }
          float chromaAmt = min(0.018, (uSpeedFx * 0.0042 + uWarp * 0.0115 + uDamage * 0.0085 + uReflex * 0.0052 + uPhase * 0.0058 + uSingularity * 0.0072 + uImpactPulse * 0.0055) * smoothstep(0.14, 0.72, rad));
          vec3 col;
          if (chromaAmt > 0.0001) {
            vec2 dir = rad > 1e-4 ? center / rad : vec2(0.0);
            vec2 ca = dir * chromaAmt;
            col.r = texture2D(tScene, clamp(sampleUv + ca, vec2(0.0), vec2(1.0))).r;
            col.g = texture2D(tScene, sampleUv).g;
            col.b = texture2D(tScene, clamp(sampleUv - ca, vec2(0.0), vec2(1.0))).b;
          } else {
            col = texture2D(tScene, sampleUv).rgb;
          }
          if (uWake.y > 0.0) {
            // eyes that will not focus yet: a wide, grainy disc of samples
            float spin = hash21(gl_FragCoord.xy) * 6.2832;
            vec2 wide = uTexel * (uWake.y * 0.032 / uTexel.y);
            for (int i = 0; i < 14; i++) {
              float a = spin + float(i) * 2.39996;
              col += texture2D(tScene, vUv + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 14.0) * wide).rgb;
            }
            col /= 15.0;
          }
          // Sample whole texels around this one: when the scene renders below
          // canvas resolution, offsets from an off-centre point land unevenly
          // and ink stripes across flat ground.
          vec2 o = uTexel * max(1.0, floor(uThickness + 0.5));
          vec2 c0 = (floor(vUv / uTexel) + 0.5) * uTexel;
          // The lit pass includes the moving meadow and illuminated parts
          // omitted from the normal pass. Keep distant ink behind them.
          float visibleDepth = -perspectiveDepthToViewZ(texture2D(tVisibleDepth, c0).r, uNear, uFar);
          if (uOutline > 0.0) {
            float d  = linDepth(c0);
            float dl = linDepth(c0 - vec2(o.x, 0.0));
            float w = invDepth(c0);
            float bend = abs(invDepth(c0 - vec2(o.x, 0.0)) + invDepth(c0 + vec2(o.x, 0.0)) - 2.0 * w)
                       + abs(invDepth(c0 + vec2(0.0, o.y)) + invDepth(c0 - vec2(0.0, o.y)) - 2.0 * w);
            float dEdge = smoothstep(0.012, 0.045, bend * min(d, dl));
            vec3 n = nrm(c0);
            float nEdge = (1.0 - dot(n, nrm(c0 - vec2(o.x, 0.0))))
                        + (1.0 - dot(n, nrm(c0 + vec2(o.x, 0.0))))
                        + (1.0 - dot(n, nrm(c0 + vec2(0.0, o.y))))
                        + (1.0 - dot(n, nrm(c0 - vec2(0.0, o.y))));
            nEdge = smoothstep(0.3, 0.9, nEdge);
            float dist = min(d, dl);
            float fade = 1.0 - smoothstep(60.0, 450.0, dist) * 0.75;
            if (uNormalFar < uFar - 0.5) {
              float fadeStart = min(60.0, uNormalFar * 0.45);
              float fadeEnd = uNormalFar * 0.92;
              fade = 1.0 - smoothstep(fadeStart, fadeEnd, dist);
            }
            float edge = max(dEdge, nEdge) * uOutline * fade * texture2D(tNormal, c0).a * (1.0 - smoothstep(0.0, 0.3, uWake.y));
            vec3 inkTone = mix(uInk, uAtmoColor * 0.42, smoothstep(45.0, 260.0, dist) * uAtmo * 0.65);
            float unobstructed = step(d * 0.985 - 0.01, visibleDepth);
            col = mix(col, inkTone, edge * unobstructed);
          }
          if (uAtmo > 0.01) {
            float atmoDist = visibleDepth;
            if (atmoDist < uFar * 0.99) {
              float atmoFog = smoothstep(32.0, 240.0, atmoDist) * uAtmo
                * (1.0 - smoothstep(245.0, 620.0, atmoDist));
              col = mix(col, uAtmoColor, atmoFog * 0.44);
            }
          }
          // Reconstruct the actual visible surface, including grass and
          // cliffs. A flat ring disappears into the slopes of the basin.
          if (uSweep.w > 0.0 && visibleDepth > 1.2 && visibleDepth < min(220.0, uFar * 0.99)) {
            vec3 ray = (uRays * vec4(c0 * 2.0 - 1.0, 0.0, 1.0)).xyz;
            vec3 p = uSweep.xyz + ray * visibleDepth;
            float behind = uSweep.w - length(p);
            float gain = (1.0 - smoothstep(68.0, 120.0, uSweep.w)) * smoothstep(1.2, 3.0, visibleDepth);
            float width = 0.14 + 0.014 * uSweep.w;
            float rim = 1.0 - smoothstep(0.0, width, abs(behind));
            float wake = smoothstep(-width, 0.0, behind) * (1.0 - smoothstep(0.0, 13.0, behind));
            float contour = 1.0 - smoothstep(0.01, 0.08, abs(fract(p.y * 1.8) - 0.5));
            col = mix(col, vec3(0.07, 0.31, 0.47), gain * wake * 0.36);
            col += gain * vec3(0.19, 0.91, 0.93) * (rim * 0.74 + wake * (0.1 + contour * 0.24));
          }
          if (uBloom > 0.0) {
            // screen blend: light sources halo into their surroundings without
            // washing out the already pale walls
            vec3 glow = 1.0 - exp(-texture2D(tBloom, vUv).rgb * (uBloom * 0.42));
            col = 1.0 - (1.0 - min(col, vec3(1.0))) * (1.0 - glow);
          }
          if (uSpeedFx > 0.01) {
            // Crisp comic/Borderlands peripheral speed-lines radiating from center
            float ang = atan(center.y, center.x);
            float rayId = floor(ang * 22.0);
            float streak = hash21(vec2(rayId, floor(uTime * 18.0)));
            float fine = sin(ang * 44.0 + rayId * 1.7) * 0.5 + 0.5;
            float rim = smoothstep(0.30, 0.68, rad) * smoothstep(0.58, 0.96, streak * fine);
            col = mix(col, vec3(0.74, 0.97, 1.0), rim * uSpeedFx * 0.36);
          }
          if (uWarp > 0.01) {
            // Volumetric radial hyperspace streaks & prismatic tunnel glow
            float ang = atan(center.y, center.x);
            float laneA = floor((ang + 3.14159) * 28.0);
            float laneB = floor((ang + 3.14159) * 56.0);
            float flowA = fract(rad * 4.5 - uTime * 3.6 + hash21(vec2(laneA, 1.3)));
            float flowB = fract(rad * 7.2 - uTime * 5.2 + hash21(vec2(laneB, 7.9)));
            float streakA = smoothstep(0.78, 0.99, flowA) * smoothstep(0.12, 0.66, rad);
            float streakB = smoothstep(0.84, 0.99, flowB) * smoothstep(0.18, 0.72, rad);
            vec3 warpTint = mix(vec3(0.56, 0.95, 1.0), vec3(0.78, 0.56, 1.0), smoothstep(0.25, 0.75, rad));
            col += warpTint * (streakA * 0.55 + streakB * 0.38) * uWarp;
            col = mix(col, col * vec3(0.94, 0.98, 1.08) + vec3(0.10, 0.16, 0.28), smoothstep(0.28, 0.78, rad) * uWarp * 0.45);
          }
          if (uOverclock > 0.01) {
            // Electrified golden-cyan harmonic rim pulse during Overclock surges
            float ang = atan(center.y, center.x);
            float pulse = 0.62 + 0.38 * sin(uTime * 11.0 + ang * 6.0);
            float ocRim = smoothstep(0.32, 0.78, rad);
            vec3 ocTint = mix(vec3(0.42, 0.96, 1.0), vec3(1.0, 0.84, 0.42), 0.5 + 0.5 * sin(uTime * 4.2 + ang * 3.0));
            col = mix(col, col + ocTint * 0.24, ocRim * pulse * uOverclock * 0.68);
          }
          if (uReflex > 0.01) {
            // Crisp Reflex Dilation focus halo & high-clarity golden-teal rim during Perfect Dash slow-mo
            float ang = atan(center.y, center.x);
            float reflexRim = smoothstep(0.26, 0.76, rad);
            float ripple = 0.7 + 0.3 * sin(rad * 18.0 - uTime * 9.0 + ang * 2.0);
            vec3 reflexTint = mix(vec3(0.28, 0.94, 0.98), vec3(1.0, 0.78, 0.34), smoothstep(0.3, 0.75, rad));
            float lumR = dot(col, vec3(0.299, 0.587, 0.114));
            vec3 crisp = mix(vec3(lumR), col, 1.18) * vec3(0.95, 1.02, 1.08);
            col = mix(col, crisp + reflexTint * 0.18 * ripple, reflexRim * uReflex * 0.75);
          }
          if (uPhase > 0.01) {
            // Split-Fiction prismatic dual-polarity refraction & harmonic aurora edge glow
            float angP = atan(center.y, center.x);
            float phaseRim = smoothstep(0.24, 0.78, rad);
            float waveP = 0.5 + 0.5 * sin(angP * 4.0 + uTime * 3.8 - rad * 10.0);
            vec3 solarCol = vec3(1.0, 0.80, 0.42);
            vec3 voidCol = vec3(0.76, 0.52, 1.0);
            vec3 phaseTint = mix(voidCol, solarCol, waveP);
            col = mix(col, col * vec3(0.96, 0.94, 1.06) + phaseTint * 0.22, phaseRim * uPhase * 0.62);
          }
          if (uSingularity > 0.01) {
            // Golden-violet photon ring & lensing horizon shimmer
            float angS = atan(center.y, center.x);
            float lensRing = exp(-abs(rad - 0.44) * 14.0) * (0.65 + 0.35 * sin(angS * 6.0 - uTime * 5.2));
            vec3 singTint = mix(vec3(0.55, 0.38, 1.0), vec3(1.0, 0.84, 0.46), 0.5 + 0.5 * cos(angS * 3.0 + uTime * 2.4));
            col += singTint * lensRing * uSingularity * 0.42;
          }
          if (uVisor > 0.01) {
            // Tactical Analysis Visor optical scanlines & cyan-teal edge tint
            float scan = 0.5 + 0.5 * sin(gl_FragCoord.y * 1.35 + uTime * 7.0);
            float edgeRing = smoothstep(0.26, 0.74, rad);
            vec3 visorTint = vec3(0.45, 0.94, 1.0);
            col = mix(col, col * vec3(0.86, 0.98, 1.05) + visorTint * 0.07, edgeRing * uVisor * 0.65);
            col *= 1.0 - scan * 0.032 * uVisor;
          }
          if (uDamage > 0.01) {
            float dmgRim = smoothstep(0.24, 0.76, rad);
            col = mix(col, vec3(1.0, 0.18, 0.30), dmgRim * uDamage * 0.52);
          }
          if (uCritPulse > 0.01) {
            float beat = 0.55 + 0.45 * pow(max(0.0, sin(uTime * 4.8)), 4.0);
            float critRim = smoothstep(0.36, 0.84, rad);
            col = mix(col, vec3(0.86, 0.10, 0.22), critRim * uCritPulse * beat * 0.38);
          }
          if (uLastStand > 0.01) {
            // Borderlands-inspired Last Stand: desaturated crimson-gold bleedout tunnel with rhythmic pulse
            float lumLS = dot(col, vec3(0.299, 0.587, 0.114));
            float beatLS = 0.62 + 0.38 * pow(max(0.0, sin(uTime * 6.4)), 3.0);
            float tunnel = smoothstep(0.18, 0.72, rad);
            col = mix(col, vec3(lumLS) * vec3(1.06, 0.88, 0.84), uLastStand * 0.48);
            col = mix(col, vec3(0.92, 0.16, 0.24) + vec3(0.22, 0.12, 0.0) * (1.0 - tunnel), tunnel * uLastStand * beatLS * 0.64);
          }
          if (uRain > 0.01) {
            // Subtle diagonal visor rain-streaks & cool ion refraction sheen during Serath storms
            vec2 ruv = vec2(vUv.x * 26.0 + vUv.y * 5.0, vUv.y * 9.0 + uTime * 3.8);
            float colId = floor(ruv.x);
            float drop = fract(ruv.y + hash21(vec2(colId, 4.7)) * 6.0);
            float streakR = smoothstep(0.82, 0.99, drop) * smoothstep(0.08, 0.22, abs(fract(ruv.x) - 0.5) < 0.08 ? 0.22 : 0.0);
            float visorRim = smoothstep(0.18, 0.76, rad);
            col += vec3(0.56, 0.92, 1.0) * streakR * visorRim * uRain * 0.22;
          }
          vec2 vq = center * vec2(1.0, 0.82);
          col *= 1.0 - uVignette * smoothstep(0.32, 0.86, length(vq));
          col *= exp2(uExposure + uFlash * 0.38 + uImpactPulse * 0.22);
          if (uImpactPulse > 0.01) {
            float impRim = smoothstep(0.22, 0.78, rad);
            col += vec3(0.36, 0.28, 0.14) * impRim * uImpactPulse * 0.42;
          }
          if (uFlash > 0.01) {
            col = mix(col, col + vec3(0.28, 0.34, 0.48), uFlash * 0.35);
          }
          if (uFilter > 0.5) {
            float lum = dot(col, vec3(0.299, 0.587, 0.114));
            if (uFilter < 1.5) {
              // 1: Noir Ink — crisp graphic novel monochrome with deep violet ink shadows
              float c = smoothstep(0.06, 0.94, lum);
              col = mix(vec3(0.09, 0.07, 0.14), vec3(0.95, 0.97, 1.0), c);
            } else if (uFilter < 2.5) {
              // 2: Violet Dream — vivid twilight synthwave lift
              col = mix(vec3(lum), col, 1.35);
              col = col * vec3(1.06, 0.90, 1.18) + vec3(0.04, 0.0, 0.07);
            } else if (uFilter < 3.5) {
              // 3: Amber Dusk — warm cinematic desert sci-fi grade
              col = mix(vec3(lum), col, 1.15);
              col = col * vec3(1.14, 0.98, 0.82) + vec3(0.04, 0.015, 0.0);
            } else {
              // 4: Moebius Ink — warm ochre highlights, cool cobalt-teal shadows, Ligne Claire separation
              float sep = smoothstep(0.05, 0.95, lum);
              vec3 sat = mix(vec3(lum), col, 1.24);
              vec3 cool = sat * vec3(0.84, 0.96, 1.12) + vec3(0.02, 0.03, 0.07);
              vec3 warm = sat * vec3(1.12, 1.02, 0.88) + vec3(0.04, 0.02, 0.0);
              col = mix(cool, warm, sep);
            }
          }
          if (uWake.z > 0.0) {
            float grey = dot(col, vec3(0.3, 0.59, 0.11));
            col = mix(col, grey * vec3(0.7, 0.98, 1.2), uWake.z * 0.75);
          }
          if (uWake.x > 0.0) {
            // two eyelids meeting on a shallow curve
            float x = vUv.x * 2.0 - 1.0, y = abs(vUv.y * 2.0 - 1.0);
            float gap = ((1.0 - uWake.x) * 2.3 - 0.1) * (1.0 - 0.32 * x * x);
            col = mix(col, vec3(0.012, 0.004, 0.012), smoothstep(gap - 0.3, gap + 0.05, y));
          }
          col = mix(col, uFadeColor, uFade);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          // Fine, stationary paper grain in display space. Adding the noise
          // before sRGB conversion exaggerated it sharply in dark interiors.
          float g = hash21(floor(gl_FragCoord.xy));
          gl_FragColor.rgb += (g - 0.5) * uGrain * (1.0 - uFade) * (1.0 - uWake.x);
        }`,
    });
    this.compositeMat = mat;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.clearNormal = new THREE.Color(0.5, 0.5, 1.0);
    this._normalClearBefore = new THREE.Color();
    this.clearScene = new THREE.Color(0xd3c2ec);
  }

  // Bloom: a masked bright pass (the scene target's alpha marks light sources)
  // followed by a small dual-filter blur pyramid. Seven cheap passes at half
  // resolution and below.
  _initBloom() {
    const gl = this.renderer;
    const float = gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float');
    const opts = {
      depthBuffer: false,
      type: float ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    };
    this.bloomRTs = [];
    for (let i = 0; i < 4; i++) this.bloomRTs.push(new THREE.WebGLRenderTarget(2, 2, opts));
    this.bloomUpRTs = [];
    for (let i = 0; i < 3; i++) this.bloomUpRTs.push(new THREE.WebGLRenderTarget(2, 2, opts));
    const vertexShader = /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false });
    this.brightMat = pass(/* glsl */ `
      precision highp float;
      uniform sampler2D tSrc;
      uniform vec2 uTexel;
      varying vec2 vUv;
      vec3 tap(vec2 uv) {
        vec4 c = texture2D(tSrc, uv);
        float peak = max(c.r, max(c.g, c.b));
        return c.rgb * clamp(c.a, 0.0, 1.0) * smoothstep(0.05, 0.4, peak);
      }
      void main() {
        vec2 o = uTexel * 0.5;
        vec3 c = tap(vUv + vec2(-o.x, -o.y)) + tap(vUv + vec2(o.x, -o.y)) + tap(vUv + vec2(-o.x, o.y)) + tap(vUv + vec2(o.x, o.y));
        gl_FragColor = vec4(c * 0.25, 1.0);
      }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.downMat = pass(/* glsl */ `
      precision highp float;
      uniform sampler2D tSrc;
      uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec2 o = uTexel;
        vec3 c = texture2D(tSrc, vUv).rgb * 4.0;
        c += texture2D(tSrc, vUv + vec2(-o.x, -o.y)).rgb;
        c += texture2D(tSrc, vUv + vec2(o.x, -o.y)).rgb;
        c += texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb;
        c += texture2D(tSrc, vUv + vec2(o.x, o.y)).rgb;
        gl_FragColor = vec4(c / 8.0, 1.0);
      }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.upMat = pass(/* glsl */ `
      precision highp float;
      uniform sampler2D tSrc, tAdd;
      uniform vec2 uTexel;
      uniform float uSpread;
      varying vec2 vUv;
      void main() {
        vec2 o = uTexel;
        vec3 c = texture2D(tSrc, vUv + vec2(-o.x * 2.0, 0.0)).rgb + texture2D(tSrc, vUv + vec2(o.x * 2.0, 0.0)).rgb
               + texture2D(tSrc, vUv + vec2(0.0, -o.y * 2.0)).rgb + texture2D(tSrc, vUv + vec2(0.0, o.y * 2.0)).rgb;
        c += (texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x, o.y)).rgb
            + texture2D(tSrc, vUv + vec2(-o.x, -o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x, -o.y)).rgb) * 2.0;
        gl_FragColor = vec4(c / 12.0 * uSpread + texture2D(tAdd, vUv).rgb, 1.0);
      }`, { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uSpread: { value: 1 } });
    this.uniforms.tBloom.value = this.bloomUpRTs[0].texture;
  }

  _blit(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  _renderBloom() {
    const { bloomRTs: down, bloomUpRTs: up } = this;
    this.brightMat.uniforms.tSrc.value = this.sceneRT.texture;
    this.brightMat.uniforms.uTexel.value.copy(this.uniforms.uTexel.value);
    this._blit(this.brightMat, down[0]);
    for (let i = 1; i < down.length; i++) {
      this.downMat.uniforms.tSrc.value = down[i - 1].texture;
      this.downMat.uniforms.uTexel.value.set(1 / down[i - 1].width, 1 / down[i - 1].height);
      this._blit(this.downMat, down[i]);
    }
    // walk back up, adding each sharper level so the halo has a tight core and a wide skirt
    let src = down[down.length - 1];
    for (let i = up.length - 1; i >= 0; i--) {
      this.upMat.uniforms.tSrc.value = src.texture;
      this.upMat.uniforms.tAdd.value = down[i].texture;
      this.upMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this._blit(this.upMat, up[i]);
      src = up[i];
    }
    this.quad.material = this.compositeMat;
  }

  setSize(w, h) {
    w = Math.max(2, w); h = Math.max(2, h);
    this.sceneRT.setSize(w, h);
    this.normalRT.setSize(w, h);
    this.uniforms.uTexel.value.set(1 / w, 1 / h);
    for (let i = 0; i < this.bloomRTs.length; i++) {
      const bw = Math.max(2, Math.round(w / (2 << i))), bh = Math.max(2, Math.round(h / (2 << i)));
      this.bloomRTs[i].setSize(bw, bh);
      if (this.bloomUpRTs[i]) this.bloomUpRTs[i].setSize(bw, bh);
    }
  }

  // Walk scene nodes for shader compilation.
  // - `visibleOnly`: skip any hidden node and its descendants.
  // - `visibleRoots`: only traverse visible top-level children of `scene`
  //   (still descending into hidden sub-objects inside those active roots,
  //   such as inactive raiders, bolts, or interior effects).
  // - `skip`: optional Set of Object3Ds whose subtrees are pruned even under a
  //   visible root (e.g. hidden `starship.interior` under visible `starship.group`).
  _traverseCompileTarget(fn, { visibleOnly = false, visibleRoots = false, skip = null } = {}) {
    const hasSkip = Boolean(skip && skip.size > 0);
    if (hasSkip && skip.has(this.scene)) return;
    const walk = (node) => {
      if (hasSkip && skip.has(node)) return;
      if (visibleOnly && !node.visible) return;
      fn(node);
      const { children } = node;
      for (let i = 0; i < children.length; i++) walk(children[i]);
    };
    if (visibleRoots) {
      const { children } = this.scene;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (!child.visible || (hasSkip && skip.has(child))) continue;
        walk(child);
      }
      return;
    }
    if (hasSkip) {
      walk(this.scene);
    } else if (visibleOnly) {
      this.scene.traverseVisible(fn);
    } else {
      this.scene.traverse(fn);
    }
  }

  // Compile scene programs against the render targets live frames use, so the
  // program cache keys (which include output color space) match render().
  // `visibleOnly` skips hidden objects, `visibleRoots` scopes traversal to
  // visible top-level scene roots, and `skip` prunes specific subtrees.
  compile({ visibleOnly = false, visibleRoots = false, skip = null } = {}) {
    const { renderer, scene, camera } = this;
    const scoped = visibleOnly || visibleRoots || Boolean(skip && skip.size > 0);
    const target = scoped
      ? { traverse: (f) => this._traverseCompileTarget(f, { visibleOnly, visibleRoots, skip }), traverseVisible() {} }
      : scene;
    const prev = renderer.getRenderTarget();
    const mask = camera.layers.mask;
    camera.layers.set(0);
    scene.overrideMaterial = this.normalMat;
    renderer.setRenderTarget(this.normalRT);
    renderer.compile(target, camera, scene);
    scene.overrideMaterial = null;
    camera.layers.mask = mask;
    renderer.setRenderTarget(this.sceneRT);
    renderer.compile(target, camera, scene);
    renderer.setRenderTarget(prev);
  }

  // Collect renderable objects for incremental shader compilation.
  createCompileBatch({ visibleOnly = false, visibleRoots = false, skip = null } = {}) {
    const objects = [];
    const collect = (o) => {
      if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.material) objects.push(o);
    };
    this._traverseCompileTarget(collect, { visibleOnly, visibleRoots, skip });
    return { objects, phase: 'normal', cursor: 0, done: objects.length === 0 };
  }

  // Compile one bounded slice of a batch created by createCompileBatch().
  // Compiles every object against both normalRT and sceneRT with matching active
  // lights, restoring overrideMaterial, camera layers, and render target after
  // every slice. Returns true when both passes have completed.
  compileSlice(batch, { budgetMs = 8, maxObjects = 256, now = () => performance.now() } = {}) {
    if (!batch || batch.done) return true;
    const { renderer, scene, camera } = this;
    const { objects } = batch;
    const started = now();
    let compiled = 0;

    const runPhase = (useNormal) => {
      const target = {
        traverse: (f) => {
          while (batch.cursor < objects.length) {
            f(objects[batch.cursor++]);
            compiled++;
            if (compiled >= maxObjects) break;
            if (budgetMs > 0 && now() - started >= budgetMs) break;
          }
        },
        traverseVisible() {},
      };
      const prev = renderer.getRenderTarget();
      const prevFace = renderer.getActiveCubeFace();
      const prevMip = renderer.getActiveMipmapLevel();
      const mask = camera.layers.mask;
      const prevOverride = scene.overrideMaterial;
      try {
        if (useNormal) {
          camera.layers.set(0);
          scene.overrideMaterial = this.normalMat;
          renderer.setRenderTarget(this.normalRT);
        } else {
          scene.overrideMaterial = null;
          renderer.setRenderTarget(this.sceneRT);
        }
        renderer.compile(target, camera, scene);
      } finally {
        scene.overrideMaterial = prevOverride;
        camera.layers.mask = mask;
        renderer.setRenderTarget(prev, prevFace, prevMip);
      }
    };

    if (batch.phase === 'normal') {
      runPhase(true);
      if (batch.cursor >= objects.length) {
        batch.phase = 'scene';
        batch.cursor = 0;
      }
    }
    if (batch.phase === 'scene' && batch.cursor < objects.length) {
      const budgetLeft = budgetMs <= 0 || now() - started < budgetMs;
      if (compiled === 0 || (compiled < maxObjects && budgetLeft)) {
        runPhase(false);
      }
    }
    if (batch.phase === 'scene' && batch.cursor >= objects.length) {
      batch.done = true;
    }
    return batch.done;
  }

  // The normal/depth pass, also drawn by the warm-up: compile() does not build
  // the normal or shadow-depth programs that live frames use.
  drawNormals() {
    const { renderer, scene, camera } = this;
    const mask = camera.layers.mask;
    const priorFar = camera.far;
    const normalFar = Number.isFinite(this.outlineFar) ? Math.min(priorFar, this.outlineFar) : priorFar;
    const farChanged = normalFar !== priorFar;
    const priorOverride = scene.overrideMaterial;
    const priorRT = renderer.getRenderTarget();
    const priorFace = renderer.getActiveCubeFace();
    const priorMip = renderer.getActiveMipmapLevel();
    const priorClear = renderer.getClearColor(this._normalClearBefore);
    const priorAlpha = renderer.getClearAlpha();
    const priorAutoClear = renderer.autoClear;
    if (this.uniforms?.uNormalFar) this.uniforms.uNormalFar.value = normalFar;
    try {
      if (farChanged) {
        camera.far = normalFar;
        camera.updateProjectionMatrix();
      }
      camera.layers.set(0);
      scene.overrideMaterial = this.normalMat;
      renderer.setRenderTarget(this.normalRT);
      renderer.setClearColor(this.clearNormal, 1);
      renderer.clear();
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
      if (this.veiled) {
        camera.layers.set(2);
        renderer.autoClear = false;
        renderer.render(scene, camera);
      }
    } finally {
      if (farChanged) {
        camera.far = priorFar;
        camera.updateProjectionMatrix();
      }
      camera.layers.mask = mask;
      scene.overrideMaterial = priorOverride;
      renderer.autoClear = priorAutoClear;
      renderer.setRenderTarget(priorRT, priorFace, priorMip);
      renderer.setClearColor(priorClear, priorAlpha);
    }
  }

  render(time) {
    const { renderer, scene, camera } = this;
    this.uniforms.uTime.value = time;
    this.uniforms.uNear.value = camera.near;
    this.uniforms.uFar.value = camera.far;
    this.uniforms.uNormalFar.value = Number.isFinite(this.outlineFar) ? Math.min(camera.far, this.outlineFar) : camera.far;

    // Nothing moves between the passes, so walk the scene's matrices only once.
    scene.updateMatrixWorld();
    scene.matrixWorldAutoUpdate = false;

    // The normal/depth pass only feeds outline edges; skip it when outlines are off.
    if (this.uniforms.uOutline.value > 0) this.drawNormals();

    renderer.setRenderTarget(this.sceneRT);
    renderer.setClearColor(this.clearScene, 0);
    renderer.clear();
    renderer.render(scene, camera);

    // A perspective camera's inverse projection maps NDC at z=0 to
    // a ray with view z=-1. Rotate it without translating its origin.
    if (this.uniforms.uSweep?.value.w > 0) {
      this.uniforms.uRays.value.copy(camera.matrixWorld).setPosition(0, 0, 0).multiply(camera.projectionMatrixInverse);
    }
    if (this.uniforms.uBloom.value > 0) this._renderBloom();

    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
    scene.matrixWorldAutoUpdate = true;
  }
}

// The layer 2 twin of a pane of glass. `glass` says how thick the frost is:
// its map's alpha, or an alphaMap.
export function veil(pane, glass) {
  const material = new THREE.MeshBasicMaterial({
    ...glass, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const twin = new THREE.Mesh(pane.geometry, material);
  twin.layers.set(2);
  return twin;
}
