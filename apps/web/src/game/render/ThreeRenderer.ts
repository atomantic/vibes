import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  BasicShadowMap,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  CineonToneMapping,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  FogExp2,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  type IUniform,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  Quaternion,
  RingGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import {
  ARRIVAL_ECHO_SHARDS,
  ARRIVAL_SLICE_DEFINITION,
  ARRIVAL_POND,
  ARRIVAL_SLICE_POSITIONS,
  ARRIVAL_TERRAIN_CELL_SIZE_METERS,
  ARRIVAL_TERRAIN_ORIGIN,
  ARRIVAL_TERRAIN_RESOLUTION,
  assertValidArrivalSliceDefinition,
  arrivalTerrainHeight,
  createSeededRandomStream,
  type ArrivalContentGeneratorId,
  type CrossingSegmentDescriptor,
  type DistantSilhouetteDescriptor,
  type EchoShardKey,
  type ScatterDescriptor,
  type ScatterGeneratorId,
  type ScatterArchetypeDescriptor,
  type SilhouetteArchetypeDescriptor,
  type SilhouetteGeneratorId,
  type VisualGeneratorDescriptor,
  type Vec3,
} from '@vibes/world';
import { WORLD_CELL_SIZE, type ObjectiveSnapshot, type SimulationSnapshot } from '@vibes/protocol';

import { selectAvatarAnimation, type AvatarAnimationState } from './avatarAnimation';
import type { RobotAvatar } from './RobotAvatar';
import type { ScenicCameraPose } from './scenicTour';
import {
  addStylizedWaterRipple,
  createDistanceTierEnvironment,
  disposeEnvironmentObject,
  createStylizedGrassField,
  createStylizedSeabedMaterial,
  createStylizedTerrainMaterial,
  createStylizedWaterMaterial,
  createStylizedWaterState,
  partitionInstancedScatter,
  type DistanceTierEnvironment,
  type EnvironmentLodTier,
  type ScatterBand,
} from './StylizedEnvironment';
import { newlyCollectedEchoShards } from './shardVisibility';

export interface RenderMetrics {
  readonly fps: number;
  readonly frameTimeMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly environmentLod: EnvironmentLodMetric;
}

export interface AvatarDiagnostics {
  readonly status: 'loading' | 'ready' | 'fallback';
  readonly kind: 'robot-expressive' | 'procedural';
  readonly animation: AvatarAnimationState;
  readonly activeClip: string | null;
  readonly clips: readonly string[];
}

export interface CameraDiagnostics {
  readonly mode: 'gameplay' | 'scenic';
  readonly aspect: number;
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly gameplayPosition: { readonly x: number; readonly y: number; readonly z: number };
}

const COLOR = {
  skyTop: new Color('#5faebf'),
  skyHorizon: new Color('#f3af78'),
  finaleSkyTop: new Color('#3d6a86'),
  finaleSkyHorizon: new Color('#ffd9a0'),
  finaleFog: new Color('#a89f8d'),
  sand: new Color('#d7b98c'),
  grass: new Color('#628b6d'),
  rock: new Color('#8c7169'),
  cliff: new Color('#51666a'),
  water: new Color('#1d8891'),
  resonance: new Color('#63f2db'),
  coral: new Color('#f07f6d'),
} as const;
const AVATAR_VISUAL_VERTICAL_OFFSET_METERS = -0.37;
const ROBOT_AVATAR_URL = `${import.meta.env.BASE_URL}models/RobotExpressive.glb`;
const FULL_ROTATION_RADIANS = Math.PI * 2;
const BASE_FIELD_OF_VIEW_DEGREES = 68;
const SPRINT_FIELD_OF_VIEW_KICK_DEGREES = 5.5;
const GLIDE_FIELD_OF_VIEW_KICK_DEGREES = 3.5;
const FINALE_BLEND_SECONDS = 5;
const BURST_LIFETIME_SECONDS = 0.9;
const ECHO_SHARD_BOB_METERS = 0.22;
const BEACON_HALO_COLOR_DORMANT = new Color('#f3b562');
const BEACON_HALO_COLOR_LIT = new Color('#fff3d0');
// Traversal references mirrored from the simulation constants so presentation
// tuning stays decoupled from authoritative gameplay values.
const RUN_SPEED_REFERENCE_METERS_PER_SECOND = 5.5;
const SPRINT_SPEED_REFERENCE_METERS_PER_SECOND = 8;
const GLIDE_ENGAGE_FALL_REFERENCE_METERS_PER_SECOND = -1.5;

function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b_79f5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function toVector3(value: Vec3): Vector3 {
  return new Vector3(value.x, value.y, value.z);
}

function objectiveEquals(left: ObjectiveSnapshot, right: ObjectiveSnapshot): boolean {
  return (
    left.arrivalChimeActivated === right.arrivalChimeActivated &&
    left.crossingRaised === right.crossingRaised &&
    left.loomAwakened === right.loomAwakened &&
    left.optionalVistaFound === right.optionalVistaFound &&
    left.checkpoint === right.checkpoint
  );
}

function lerpAngle(current: number, target: number, alpha: number): number {
  const shortestDelta =
    MathUtils.euclideanModulo(target - current + Math.PI, FULL_ROTATION_RADIANS) - Math.PI;
  return current + shortestDelta * alpha;
}

type ScatterGenerator = (descriptor: ScatterDescriptor, random: () => number) => Object3D;

interface SilhouetteGeneratorContext {
  readonly definition: DistantSilhouetteDescriptor;
  readonly group: Group;
  readonly material: MeshStandardMaterial;
  readonly haloMaterial: MeshBasicMaterial;
}

type SilhouetteGenerator = (context: SilhouetteGeneratorContext) => void;

function ignoreCompassBearingChange(bearingDegrees: number | null): void {
  void bearingDegrees;
}

export type EnvironmentLodMetric = EnvironmentLodTier | 'mixed';

interface EnvironmentScatterRegion extends ScatterBand {
  readonly center: { readonly x: number; readonly y: number; readonly z: number };
  readonly nearDistance: number;
  readonly farDistance: number;
}

// The arrival slice is long in z, so one LOD center for the whole scatter would
// flip every blade at once. Each region owns the instances of every scatter
// descriptor that fall inside its z band and swaps on its own distance.
const ENVIRONMENT_SCATTER_REGIONS: readonly EnvironmentScatterRegion[] = [
  { maxZ: 25, center: { x: 0, y: 8, z: 8.5 }, nearDistance: 28, farDistance: 36 },
  { maxZ: 75, center: { x: 0, y: 8, z: 50 }, nearDistance: 28, farDistance: 36 },
  {
    maxZ: Number.POSITIVE_INFINITY,
    center: { x: ARRIVAL_POND.centerX, y: 5, z: ARRIVAL_POND.centerZ },
    nearDistance: 28,
    farDistance: 36,
  },
];
// The far tier keeps every fourth placement of the near tier.
const ENVIRONMENT_FAR_SCATTER_STRIDE = 4;

function isInstancedMesh(object: Object3D): object is InstancedMesh {
  return object instanceof InstancedMesh;
}

function summarizeEnvironmentLod(
  environments: readonly DistanceTierEnvironment[],
): EnvironmentLodMetric {
  let hasNear = false;
  let hasFar = false;
  for (const environment of environments) {
    if (environment.activeTier === 'near') hasNear = true;
    if (environment.activeTier === 'far') hasFar = true;
  }
  if (hasNear && hasFar) return 'mixed';
  return hasFar ? 'far' : 'near';
}

export class ThreeRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(BASE_FIELD_OF_VIEW_DEGREES, 1, 0.1, 700);
  readonly #scenicCamera = new PerspectiveCamera(BASE_FIELD_OF_VIEW_DEGREES, 1, 0.1, 700);
  #activeCamera: PerspectiveCamera = this.#camera;
  readonly #avatar = new Group();
  readonly #proceduralAvatar = new Group();
  readonly #avatarTarget = new Vector3(
    ARRIVAL_SLICE_POSITIONS.arrivalSpawn.x,
    ARRIVAL_SLICE_POSITIONS.arrivalSpawn.y,
    ARRIVAL_SLICE_POSITIONS.arrivalSpawn.z,
  );
  readonly #cameraTarget = new Vector3();
  readonly #cameraDesired = new Vector3();
  readonly #loomRings: Mesh[] = [];
  readonly #crossingMeshes = new Map<string, Mesh>();
  readonly #crossingTargets = new Map<string, number>();
  readonly #resonanceMaterials: MeshStandardMaterial[] = [];
  readonly #waterTime = { value: 0 };
  readonly #waterState = createStylizedWaterState(this.#waterTime);
  readonly #lastWaterRipplePosition = new Vector2(
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  );
  readonly #dust: Points;
  readonly #dustBase: Float32Array;
  readonly #finaleBlendUniform: IUniform<number>;
  readonly #background = new Color();
  readonly #fog = new FogExp2('#8db5af', 0.0038);
  readonly #sun: DirectionalLight;
  readonly #hemisphere: HemisphereLight;
  readonly #echoShardGroups = new Map<EchoShardKey, Group>();
  readonly #echoShardBaseY = new Map<EchoShardKey, number>();
  readonly #environmentLods: DistanceTierEnvironment[] = [];
  readonly #beaconHaloMaterial: MeshBasicMaterial;
  readonly #bursts: {
    readonly mesh: Mesh;
    age: number;
  }[] = [];
  #collectedEchoShards: readonly EchoShardKey[] = [];
  #shardsInitialized = false;
  #finaleBlend = 0;
  #currentFieldOfView = BASE_FIELD_OF_VIEW_DEGREES;
  #lastCompassBearingDegrees = Number.NaN;
  #resizeObserver: ResizeObserver | null = null;
  readonly #container: HTMLElement;
  readonly #onCompassBearingChange: (bearingDegrees: number | null) => void;

  #objective: ObjectiveSnapshot = {
    arrivalChimeActivated: false,
    crossingRaised: false,
    loomAwakened: false,
    optionalVistaFound: false,
    collectedEchoShards: [],
    checkpoint: 'shore',
  };
  #playerVelocity = new Vector3();
  #playerYaw = 0;
  #playerGrounded = true;
  #avatarLoadStatus: AvatarDiagnostics['status'] = 'loading';
  #avatarAnimation: AvatarAnimationState = 'idle';
  #robotAvatar: RobotAvatar | null = null;
  #contextLost = false;
  #frameAccumulator = 0;
  #frameSamples = 0;
  #environmentLod: EnvironmentLodMetric = 'near';
  #metrics: RenderMetrics = {
    fps: 0,
    frameTimeMs: 0,
    drawCalls: 0,
    triangles: 0,
    environmentLod: 'near',
  };
  #disposed = false;
  #nextWaterRippleTime = 0;
  readonly #scatterGenerators: Readonly<Record<ScatterGeneratorId, ScatterGenerator>> = {
    'scatter-rock': (descriptor, random) => {
      return this.#createRockScatter(descriptor, random);
    },
    'scatter-coral': (descriptor, random) => {
      return this.#createCoralScatter(descriptor, random);
    },
    'scatter-reed': (descriptor, random) => {
      return this.#createReedScatter(descriptor, random);
    },
    'scatter-grass': (descriptor, random) => {
      return this.#createGrassScatter(descriptor, random);
    },
    'scatter-meadow': (descriptor, random) => {
      return this.#createMeadowScatter(descriptor, random);
    },
    'scatter-launch-grass': (descriptor, random) => {
      return this.#createLaunchGrassScatter(descriptor, random);
    },
  };
  readonly #silhouetteGenerators: Readonly<Record<SilhouetteGeneratorId, SilhouetteGenerator>> = {
    'silhouette-forest-basin': (context) => {
      this.#buildForestBasinSilhouette(context);
    },
    'silhouette-wind-canyon': (context) => {
      this.#buildWindCanyonSilhouette(context);
    },
    'silhouette-sky-ruin': (context) => {
      this.#buildSkyRuinSilhouette(context);
    },
    'silhouette-beacon-spire': (context) => {
      this.#buildBeaconSpireSilhouette(context);
    },
  };

  constructor(
    container: HTMLElement,
    onCompassBearingChange: (bearingDegrees: number | null) => void = ignoreCompassBearingChange,
  ) {
    this.#container = container;
    assertValidArrivalSliceDefinition();
    this.#onCompassBearingChange = onCompassBearingChange;
    this.#renderer = new WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.canvas = this.#renderer.domElement;
    this.canvas.dataset['testid'] = 'game-canvas';
    this.canvas.setAttribute('aria-label', 'Resonance Reach game world');
    this.canvas.setAttribute('aria-describedby', 'game-control-instructions');
    this.canvas.setAttribute('role', 'img');
    this.canvas.tabIndex = 0;
    try {
      this.#renderer.outputColorSpace = SRGBColorSpace;
      this.#renderer.toneMapping = ACESFilmicToneMapping;
      this.#renderer.toneMappingExposure = 1.08;
      this.#renderer.shadowMap.enabled = true;
      this.#renderer.shadowMap.type = BasicShadowMap;
      container.append(this.canvas);

      this.canvas.addEventListener('webglcontextlost', this.#onContextLost);
      this.canvas.addEventListener('webglcontextrestored', this.#onContextRestored);

      this.#scene.background = this.#background.copy(COLOR.skyHorizon);
      this.#scene.fog = this.#fog;

      const lights = this.#buildLights();
      this.#sun = lights.sun;
      this.#hemisphere = lights.hemisphere;
      const sky = this.#buildSky();
      this.#finaleBlendUniform = sky.finaleBlendUniform;
      this.#beaconHaloMaterial = sky.beaconHaloMaterial;
      this.#buildWorldContent(sky.beaconHaloMaterial);
      this.#buildEchoShards();
      this.#buildBurstPool();
      this.#buildAvatar();
      const dust = this.#buildDust();
      this.#dust = dust.points;
      this.#dustBase = dust.base;

      this.#avatar.position.copy(this.#avatarTarget);
      this.#camera.position.set(7, 7, 120);
      this.#camera.lookAt(this.#avatar.position);

      this.#resizeObserver = new ResizeObserver(this.#resize);
      this.#resizeObserver.observe(container);
      window.addEventListener('resize', this.#resize);
      this.#resize();
      this.#loadRobotAvatar();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get contextLost(): boolean {
    return this.#contextLost;
  }

  get metrics(): RenderMetrics {
    return this.#metrics;
  }

  get avatarDiagnostics(): AvatarDiagnostics {
    return {
      status: this.#avatarLoadStatus,
      kind: this.#avatarLoadStatus === 'ready' ? 'robot-expressive' : 'procedural',
      animation: this.#avatarAnimation,
      activeClip: this.#robotAvatar?.activeClip ?? null,
      clips: this.#robotAvatar?.clipNames ?? [],
    };
  }

  get cameraDiagnostics(): CameraDiagnostics {
    return {
      mode: this.#activeCamera === this.#scenicCamera ? 'scenic' : 'gameplay',
      aspect: this.#activeCamera.aspect,
      position: {
        x: this.#activeCamera.position.x,
        y: this.#activeCamera.position.y,
        z: this.#activeCamera.position.z,
      },
      gameplayPosition: {
        x: this.#camera.position.x,
        y: this.#camera.position.y,
        z: this.#camera.position.z,
      },
    };
  }

  setSnapshot(snapshot: SimulationSnapshot): void {
    const player = snapshot.entities[0];
    if (player !== undefined) {
      this.#avatarTarget.set(
        player.position.cellX * WORLD_CELL_SIZE + player.position.localX,
        player.position.y,
        player.position.cellZ * WORLD_CELL_SIZE + player.position.localZ,
      );
      this.#playerVelocity.set(...player.velocity);
      this.#playerYaw = player.yaw;
      this.#playerGrounded = player.grounded;
    }

    const previousObjective = this.#objective;
    this.#objective = snapshot.objective;

    if (!objectiveEquals(previousObjective, snapshot.objective)) {
      for (const segment of ARRIVAL_SLICE_DEFINITION.crossingSegments) {
        this.#crossingTargets.set(
          segment.id,
          snapshot.objective.crossingRaised ? segment.activePosition.y : segment.inactivePosition.y,
        );
      }
      if (snapshot.objective.arrivalChimeActivated && !previousObjective.arrivalChimeActivated) {
        this.#spawnBurst(ARRIVAL_SLICE_POSITIONS.arrivalChime, COLOR.resonance);
      }
      if (snapshot.objective.loomAwakened && !previousObjective.loomAwakened) {
        this.#spawnBurst(ARRIVAL_SLICE_POSITIONS.loom, new Color('#ffd9a0'));
      }
    }

    const collected = snapshot.objective.collectedEchoShards;
    const newlyCollected = this.#shardsInitialized
      ? newlyCollectedEchoShards(this.#collectedEchoShards, collected)
      : [];
    for (const [key, group] of this.#echoShardGroups) {
      group.visible = !collected.includes(key);
    }
    for (const key of newlyCollected) {
      const shard = ARRIVAL_ECHO_SHARDS.find(({ key: shardKey }) => shardKey === key);
      if (shard !== undefined) {
        this.#spawnBurst(shard.position, new Color(shard.accentColor));
        if (key === 'pond') {
          addStylizedWaterRipple(
            this.#waterState,
            shard.position.x,
            shard.position.z,
            this.#waterTime.value,
          );
        }
      }
    }
    this.#shardsInitialized = true;
    this.#collectedEchoShards = [...collected];
  }

  render(
    deltaSeconds: number,
    elapsedSeconds: number,
    camera: Readonly<{ yaw: number; pitch: number }>,
    reducedMotion: boolean,
    scenicPose: ScenicCameraPose | null = null,
  ): void {
    const motionScale = reducedMotion ? 0.2 : 1;
    this.#loomRings.forEach((ring, index) => {
      const direction = index % 2 === 0 ? 1 : -1;
      const speed = this.#objective.loomAwakened ? 0.34 + index * 0.08 : 0.06;
      ring.rotation.z += deltaSeconds * speed * direction * motionScale;
      const resonanceMaterial =
        this.#resonanceMaterials[Math.min(index, this.#resonanceMaterials.length - 1)];
      if (resonanceMaterial !== undefined) ring.material = resonanceMaterial;
    });

    this.#echoShardGroups.forEach((group, key) => {
      if (!group.visible) return;
      group.rotation.y += deltaSeconds * 0.9 * motionScale;
      const baseY = this.#echoShardBaseY.get(key) ?? group.position.y;
      group.position.y =
        baseY + Math.sin(elapsedSeconds * 1.4 + baseY * 3.1) * ECHO_SHARD_BOB_METERS * motionScale;
    });

    this.#updateFinale(deltaSeconds);
    this.#updateBursts(deltaSeconds, motionScale);

    this.#crossingMeshes.forEach((mesh, id) => {
      const targetY = this.#crossingTargets.get(id) ?? mesh.position.y;
      mesh.position.y = MathUtils.damp(mesh.position.y, targetY, 5, deltaSeconds);
    });

    this.#waterTime.value = elapsedSeconds * motionScale;
    this.#animateDust(elapsedSeconds, motionScale);

    if (scenicPose !== null) {
      this.#scenicCamera.position.set(
        scenicPose.position.x,
        scenicPose.position.y,
        scenicPose.position.z,
      );
      if (Math.abs(this.#scenicCamera.fov - scenicPose.fov) > 0.01) {
        this.#scenicCamera.fov = scenicPose.fov;
        this.#scenicCamera.updateProjectionMatrix();
      }
      this.#scenicCamera.lookAt(scenicPose.lookAt.x, scenicPose.lookAt.y, scenicPose.lookAt.z);
      this.#activeCamera = this.#scenicCamera;
      this.#waterState.cameraXZ.value.set(
        this.#scenicCamera.position.x,
        this.#scenicCamera.position.z,
      );
      for (const environment of this.#environmentLods) {
        environment.update(this.#scenicCamera.position);
      }
      this.#environmentLod = summarizeEnvironmentLod(this.#environmentLods);
      this.#renderer.render(this.#scene, this.#scenicCamera);
      this.#recordMetrics(deltaSeconds);
      return;
    }

    const smoothing = 1 - Math.exp(-deltaSeconds * 13);
    this.#avatar.position.lerp(this.#avatarTarget, smoothing);
    this.#avatar.rotation.y = lerpAngle(this.#avatar.rotation.y, this.#playerYaw, smoothing);
    const horizontalSpeed = Math.hypot(this.#playerVelocity.x, this.#playerVelocity.z);
    this.#avatarAnimation = selectAvatarAnimation(
      this.#playerGrounded,
      horizontalSpeed,
      this.#avatarAnimation,
    );
    this.#robotAvatar?.update(this.#avatarAnimation, horizontalSpeed, deltaSeconds);
    this.#avatar.rotation.z = MathUtils.lerp(
      this.#avatar.rotation.z,
      this.#avatarLoadStatus === 'ready' ? 0 : Math.min(horizontalSpeed * 0.012, 0.09),
      smoothing,
    );

    this.#cameraTarget.copy(this.#avatar.position).add(new Vector3(0, 0.85, 0));
    const horizontalDistance = 6.2 * Math.cos(camera.pitch);
    this.#cameraDesired.set(
      this.#cameraTarget.x + Math.sin(camera.yaw) * horizontalDistance,
      this.#cameraTarget.y + 1.4 - Math.sin(camera.pitch) * 5.2,
      this.#cameraTarget.z + Math.cos(camera.yaw) * horizontalDistance,
    );
    this.#camera.position.lerp(this.#cameraDesired, 1 - Math.exp(-deltaSeconds * 9));
    this.#camera.lookAt(this.#cameraTarget);
    this.#activeCamera = this.#camera;
    this.#waterState.cameraXZ.value.set(this.#camera.position.x, this.#camera.position.z);
    for (const environment of this.#environmentLods) environment.update(this.#camera.position);
    this.#environmentLod = summarizeEnvironmentLod(this.#environmentLods);

    // Speed reads through a gentle field-of-view widen; gliding adds a little
    // more so soaring off the ridge feels faster than sprinting the path.
    const speedRatio = MathUtils.clamp(
      (horizontalSpeed - RUN_SPEED_REFERENCE_METERS_PER_SECOND) /
        (SPRINT_SPEED_REFERENCE_METERS_PER_SECOND - RUN_SPEED_REFERENCE_METERS_PER_SECOND),
      0,
      1,
    );
    const airborneKick =
      !this.#playerGrounded &&
      this.#playerVelocity.y < GLIDE_ENGAGE_FALL_REFERENCE_METERS_PER_SECOND
        ? GLIDE_FIELD_OF_VIEW_KICK_DEGREES
        : 0;
    const targetFieldOfView = reducedMotion
      ? BASE_FIELD_OF_VIEW_DEGREES
      : BASE_FIELD_OF_VIEW_DEGREES + speedRatio * SPRINT_FIELD_OF_VIEW_KICK_DEGREES + airborneKick;
    if (Math.abs(targetFieldOfView - this.#currentFieldOfView) > 0.01) {
      this.#currentFieldOfView = MathUtils.damp(
        this.#currentFieldOfView,
        targetFieldOfView,
        4.5,
        deltaSeconds,
      );
      this.#camera.fov = this.#currentFieldOfView;
      this.#camera.updateProjectionMatrix();
    }

    // The HUD compass is driven straight from the world transform so it stays
    // frame-locked without routing React state through the render loop. The
    // write is skipped while the bearing is visually unchanged, which keeps
    // slow software-rendered machines from repainting the HUD every frame.
    const bearingToLoom = Math.atan2(
      ARRIVAL_SLICE_POSITIONS.loom.x - this.#avatar.position.x,
      ARRIVAL_SLICE_POSITIONS.loom.z - this.#avatar.position.z,
    );
    const screenBearingDegrees =
      MathUtils.euclideanModulo(
        ((camera.yaw + Math.PI - bearingToLoom) * 180) / Math.PI + 180,
        360,
      ) - 180;
    if (
      Number.isNaN(this.#lastCompassBearingDegrees) ||
      Math.abs(screenBearingDegrees - this.#lastCompassBearingDegrees) > 0.5
    ) {
      this.#lastCompassBearingDegrees = screenBearingDegrees;
      this.#onCompassBearingChange(screenBearingDegrees);
    }

    const avatarTerrainHeight = arrivalTerrainHeight(
      this.#avatar.position.x,
      this.#avatar.position.z,
    );
    const rippleDistance = Math.hypot(
      this.#avatar.position.x - this.#lastWaterRipplePosition.x,
      this.#avatar.position.z - this.#lastWaterRipplePosition.y,
    );
    if (
      avatarTerrainHeight <= 0.35 &&
      horizontalSpeed >= 0.65 &&
      elapsedSeconds >= this.#nextWaterRippleTime &&
      rippleDistance >= 0.7
    ) {
      addStylizedWaterRipple(
        this.#waterState,
        this.#avatar.position.x,
        this.#avatar.position.z,
        this.#waterTime.value,
      );
      this.#lastWaterRipplePosition.set(this.#avatar.position.x, this.#avatar.position.z);
      this.#nextWaterRippleTime = elapsedSeconds + 0.32;
    }

    this.#renderer.render(this.#scene, this.#camera);
    this.#recordMetrics(deltaSeconds);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#resizeObserver?.disconnect();
    window.removeEventListener('resize', this.#resize);
    this.canvas.removeEventListener('webglcontextlost', this.#onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.#onContextRestored);
    this.#robotAvatar?.dispose();
    for (const environment of this.#environmentLods) environment.dispose();
    this.#environmentLods.length = 0;
    this.#scene.traverse((object) => {
      disposeEnvironmentObject(object);
    });
    this.#renderer.dispose();
    this.#onCompassBearingChange(null);
    this.canvas.remove();
  }

  #buildLights(): { readonly sun: DirectionalLight; readonly hemisphere: HemisphereLight } {
    const hemisphere = new HemisphereLight('#b9e3d8', '#183a3f', 2.5);
    this.#scene.add(hemisphere);
    this.#scene.add(new AmbientLight('#ffceae', 0.55));

    const sun = new DirectionalLight('#ffe0b8', 4.2);
    sun.position.set(-38, 74, 52);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -95;
    sun.shadow.camera.right = 95;
    sun.shadow.camera.top = 95;
    sun.shadow.camera.bottom = -95;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 210;
    sun.shadow.bias = -0.00018;
    this.#scene.add(sun);
    return { sun, hemisphere };
  }

  #buildSky(): {
    readonly material: ShaderMaterial;
    readonly finaleBlendUniform: IUniform<number>;
    readonly beaconHaloMaterial: MeshBasicMaterial;
  } {
    const geometry = new SphereGeometry(500, 28, 16);
    const finaleBlendUniform: IUniform<number> = { value: 0 };
    const material = new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: COLOR.skyTop.clone() },
        horizonColor: { value: COLOR.skyHorizon.clone() },
        finaleBlend: finaleBlendUniform,
        topColorFinale: { value: COLOR.finaleSkyTop },
        horizonColorFinale: { value: COLOR.finaleSkyHorizon },
        sunColor: { value: new Color('#ffe4ba') },
      },
      vertexShader: `
        varying vec3 worldDirection;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          worldDirection = normalize(worldPosition.xyz - cameraPosition);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 topColorFinale;
        uniform vec3 horizonColorFinale;
        uniform float finaleBlend;
        uniform vec3 sunColor;
        varying vec3 worldDirection;
        void main() {
          float heightMix = smoothstep(-0.12, 0.68, worldDirection.y);
          vec3 top = mix(topColor, topColorFinale, finaleBlend);
          vec3 horizon = mix(horizonColor, horizonColorFinale, finaleBlend);
          vec3 color = mix(horizon, top, heightMix);
          vec3 sunDirection = normalize(vec3(-0.44, 0.55, 0.7));
          float sun = pow(max(dot(worldDirection, sunDirection), 0.0), 180.0);
          color += sunColor * sun * 1.8 * (1.0 - finaleBlend * 0.55);
          gl_FragColor = vec4(color, 1.0);
        }
      `,
    });
    const sky = new Mesh(geometry, material);
    this.#scene.add(sky);

    // The Beacon halo shares its material with the finale so awakening the
    // Loom visibly ignites the distant spire promised since the first ridge.
    const beaconHaloMaterial = new MeshBasicMaterial({ color: '#f3b562' });
    return { material, finaleBlendUniform, beaconHaloMaterial };
  }

  #buildWorldContent(beaconHaloMaterial: MeshBasicMaterial): void {
    const content = ARRIVAL_SLICE_DEFINITION.content;
    const builders = {
      'arrival-shore-heightfield': () => {
        this.#buildTerrain();
        this.#buildWater();
        this.#buildPathRibbon();
        this.#buildScatter();
      },
      'arrival-chime-assembly': () => {
        this.#buildArrivalChime();
      },
      'rising-stone-crossing': () => {
        this.#buildCrossing();
      },
      'loom-ring-assembly': () => {
        this.#buildLoom();
      },
      'distant-silhouette': () => {
        this.#buildSilhouettes(beaconHaloMaterial);
      },
    } satisfies Readonly<Record<ArrivalContentGeneratorId, () => void>>;
    const generatorRegistry: Readonly<Record<string, VisualGeneratorDescriptor>> =
      ARRIVAL_SLICE_DEFINITION.visualGenerators.content;
    const builderRegistry: Readonly<Record<string, () => void>> = builders;
    const descriptors = [
      content.arrivalShore,
      content.arrivalChime,
      content.crossing,
      content.loom,
      ...content.distantSilhouettes,
    ];
    const builtGenerators = new Set<ArrivalContentGeneratorId>();

    for (const descriptor of descriptors) {
      const generator = descriptor.generator;
      if (builtGenerators.has(generator)) continue;
      builtGenerators.add(generator);
      const registration = generatorRegistry[generator];
      if (registration?.kind !== 'content') {
        throw new Error(`Unknown world content generator '${generator}'.`);
      }
      const build = builderRegistry[generator];
      if (build === undefined) {
        throw new Error(`No renderer for world content generator '${generator}'.`);
      }
      build();
    }
  }

  #buildTerrain(): void {
    const columns = ARRIVAL_TERRAIN_RESOLUTION.columns;
    const rows = ARRIVAL_TERRAIN_RESOLUTION.rows;
    const vertices = new Float32Array(columns * rows * 3);
    const colors = new Float32Array(columns * rows * 3);
    const indices: number[] = [];
    const vertexColor = new Color();

    for (let row = 0; row < rows; row += 1) {
      const z = ARRIVAL_TERRAIN_ORIGIN.z + row * ARRIVAL_TERRAIN_CELL_SIZE_METERS;
      for (let column = 0; column < columns; column += 1) {
        const x = ARRIVAL_TERRAIN_ORIGIN.x + column * ARRIVAL_TERRAIN_CELL_SIZE_METERS;
        const height = arrivalTerrainHeight(x, z);
        const offset = (row * columns + column) * 3;
        vertices[offset] = x;
        vertices[offset + 1] = height;
        vertices[offset + 2] = z;

        if (height < 1.8) {
          vertexColor.copy(COLOR.sand).lerp(COLOR.coral, MathUtils.clamp((z - 96) / 44, 0, 0.18));
        } else if (height < 8.5) {
          vertexColor.copy(COLOR.grass).lerp(COLOR.rock, MathUtils.clamp(Math.abs(x) / 90, 0, 0.5));
        } else {
          vertexColor
            .copy(COLOR.rock)
            .lerp(COLOR.cliff, MathUtils.clamp((height - 9) / 8, 0, 0.72));
        }
        colors[offset] = vertexColor.r;
        colors[offset + 1] = vertexColor.g;
        colors[offset + 2] = vertexColor.b;
      }
    }

    for (let row = 0; row < rows - 1; row += 1) {
      for (let column = 0; column < columns - 1; column += 1) {
        const northWest = row * columns + column;
        const northEast = northWest + 1;
        const southWest = northWest + columns;
        const southEast = southWest + 1;
        indices.push(northWest, southWest, northEast, northEast, southWest, southEast);
      }
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(vertices, 3));
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const terrain = new Mesh(geometry, createStylizedTerrainMaterial());
    terrain.receiveShadow = true;
    this.#scene.add(terrain);
  }

  #buildWater(): void {
    const waterMaterial = createStylizedWaterMaterial(this.#waterState);
    const water = new Mesh(new PlaneGeometry(420, 430, 1, 1), waterMaterial);
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, 0.12, 38);
    water.renderOrder = 3;
    this.#scene.add(water);

    const pondSeabed = new Mesh(
      new CircleGeometry(1, 64),
      createStylizedSeabedMaterial(this.#waterState),
    );
    pondSeabed.rotation.x = -Math.PI / 2;
    pondSeabed.position.set(ARRIVAL_POND.centerX, ARRIVAL_POND.bedY + 0.02, ARRIVAL_POND.centerZ);
    pondSeabed.scale.set(ARRIVAL_POND.radiusX * 0.76, ARRIVAL_POND.radiusZ * 0.76, 1);
    pondSeabed.renderOrder = 2;
    this.#scene.add(pondSeabed);

    const pond = new Mesh(new CircleGeometry(1, 64), waterMaterial);
    pond.rotation.x = -Math.PI / 2;
    pond.position.set(ARRIVAL_POND.centerX, ARRIVAL_POND.surfaceY, ARRIVAL_POND.centerZ);
    pond.scale.set(ARRIVAL_POND.radiusX * 0.74, ARRIVAL_POND.radiusZ * 0.74, 1);
    pond.renderOrder = 3;
    this.#scene.add(pond);
  }

  #buildPathRibbon(): void {
    const routePoints = [
      ARRIVAL_SLICE_POSITIONS.arrivalSpawn,
      { x: -2, y: 2.1, z: 96 },
      ARRIVAL_SLICE_POSITIONS.mantleLedge,
      ARRIVAL_SLICE_POSITIONS.revealRidge,
      ARRIVAL_SLICE_POSITIONS.arrivalChime,
      { x: 2, y: 11, z: 34 },
    ].map(
      (position) =>
        new Vector3(position.x, arrivalTerrainHeight(position.x, position.z) + 0.12, position.z),
    );
    const curve = new CatmullRomCurve3(routePoints, false, 'catmullrom', 0.28);
    const ribbonMaterial = new MeshStandardMaterial({
      color: COLOR.resonance,
      emissive: COLOR.resonance,
      emissiveIntensity: 2.7,
      roughness: 0.25,
      metalness: 0.2,
    });
    this.#resonanceMaterials.push(ribbonMaterial);
    const ribbon = new Mesh(new TubeGeometry(curve, 180, 0.045, 5, false), ribbonMaterial);
    this.#scene.add(ribbon);
  }

  #buildArrivalChime(): void {
    const position = ARRIVAL_SLICE_POSITIONS.arrivalChime;
    const definition = ARRIVAL_SLICE_DEFINITION.content.arrivalChime;
    const group = new Group();
    group.position.set(position.x, arrivalTerrainHeight(position.x, position.z), position.z);

    const stoneMaterial = new MeshStandardMaterial({
      color: '#786b68',
      roughness: 0.8,
    });
    const resonanceMaterial = new MeshStandardMaterial({
      color: COLOR.resonance,
      emissive: COLOR.resonance,
      emissiveIntensity: 3.2,
      roughness: 0.18,
      metalness: 0.3,
    });
    this.#resonanceMaterials.push(resonanceMaterial);

    const base = new Mesh(
      new CylinderGeometry(
        definition.footprintRadiusMeters * 0.82,
        definition.footprintRadiusMeters,
        0.7,
        9,
      ),
      stoneMaterial,
    );
    base.position.y = 0.35;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    for (let index = 0; index < 3; index += 1) {
      const angle = (index / 3) * Math.PI * 2;
      const fin = new Mesh(new BoxGeometry(0.32, 3.2, 0.72), stoneMaterial);
      const finRadius = definition.footprintRadiusMeters * 0.46;
      fin.position.set(Math.sin(angle) * finRadius, 2, Math.cos(angle) * finRadius);
      fin.rotation.y = angle;
      fin.rotation.z = index === 1 ? 0.12 : -0.08;
      fin.castShadow = true;
      group.add(fin);
    }

    const core = new Mesh(new OctahedronGeometry(0.7, 0), resonanceMaterial);
    core.position.y = 3.1;
    core.castShadow = true;
    group.add(core);
    const halo = new Mesh(new TorusGeometry(1.05, 0.08, 8, 48), resonanceMaterial);
    halo.position.y = 3.1;
    halo.rotation.x = Math.PI / 2;
    group.add(halo);
    const light = new PointLight(COLOR.resonance, 7, 18, 2);
    light.position.y = 3.2;
    group.add(light);
    this.#scene.add(group);
  }

  #buildCrossing(): void {
    const material = new MeshStandardMaterial({
      color: '#9c776a',
      emissive: '#512f2b',
      emissiveIntensity: 0.25,
      roughness: 0.74,
    });
    for (const segment of ARRIVAL_SLICE_DEFINITION.crossingSegments) {
      const mesh = this.#createCrossingMesh(segment, material);
      this.#crossingMeshes.set(segment.id, mesh);
      this.#crossingTargets.set(segment.id, segment.inactivePosition.y);
      this.#scene.add(mesh);
    }
  }

  #createCrossingMesh(segment: CrossingSegmentDescriptor, material: MeshStandardMaterial): Mesh {
    const geometry = new BoxGeometry(
      segment.sizeMeters.x,
      segment.sizeMeters.y,
      segment.sizeMeters.z,
      2,
      1,
      2,
    );
    const mesh = new Mesh(geometry, material);
    mesh.position.set(
      segment.inactivePosition.x,
      segment.inactivePosition.y,
      segment.inactivePosition.z,
    );
    mesh.rotation.y = (segment.order - 1) * 0.08;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  #buildLoom(): void {
    const definition = ARRIVAL_SLICE_DEFINITION.content.loom;
    const position = ARRIVAL_SLICE_POSITIONS.loom;
    const group = new Group();
    const groundY = arrivalTerrainHeight(position.x, position.z);
    group.position.set(position.x, groundY, position.z);

    const stone = new MeshStandardMaterial({
      color: '#8d7068',
      roughness: 0.72,
      metalness: 0.08,
    });
    const darkStone = new MeshStandardMaterial({
      color: '#304a50',
      roughness: 0.84,
    });
    const glow = new MeshStandardMaterial({
      color: COLOR.resonance,
      emissive: COLOR.resonance,
      emissiveIntensity: 3.8,
      roughness: 0.14,
      metalness: 0.35,
    });
    this.#resonanceMaterials.push(glow);

    const platform = new Mesh(
      new CylinderGeometry(
        definition.platformRadiusMeters,
        definition.platformRadiusMeters,
        definition.platformHeightMeters,
        definition.platformSides,
      ),
      stone,
    );
    platform.position.y = definition.platformCenterOffsetYMeters;
    platform.castShadow = true;
    platform.receiveShadow = true;
    group.add(platform);

    for (let radius = 4; radius <= 13; radius += 3) {
      const inlay = new Mesh(new RingGeometry(radius - 0.05, radius + 0.05, 72), glow);
      inlay.rotation.x = -Math.PI / 2;
      inlay.position.y =
        definition.platformCenterOffsetYMeters + definition.platformHeightMeters / 2 + 0.01;
      group.add(inlay);
    }

    for (let index = 0; index < definition.ringCount; index += 1) {
      const ring = new Mesh(
        new TorusGeometry(
          definition.ringDiameterMeters * 0.5 + index * 0.72,
          definition.ringThicknessMeters,
          10,
          72,
        ),
        index === 1 ? glow : darkStone,
      );
      ring.position.y = 6.6;
      ring.rotation.set(Math.PI / 2 + index * 0.48, index * 0.7, index * 0.36);
      ring.castShadow = true;
      this.#loomRings.push(ring);
      group.add(ring);
    }

    const core = new Mesh(new OctahedronGeometry(1.75, 1), glow);
    core.position.y = 6.6;
    core.castShadow = true;
    group.add(core);
    const coreLight = new PointLight(COLOR.resonance, 10, 42, 2);
    coreLight.position.y = 6.6;
    group.add(coreLight);

    for (let index = 0; index < 6; index += 1) {
      const angle = (index / 6) * Math.PI * 2;
      const pillar = new Mesh(new BoxGeometry(1.25, 7.5, 1.25), darkStone);
      pillar.position.set(Math.sin(angle) * 10.5, 4.2, Math.cos(angle) * 10.5);
      pillar.rotation.y = -angle;
      pillar.rotation.z = Math.sin(angle) * 0.1;
      pillar.castShadow = true;
      group.add(pillar);
    }

    for (const socket of definition.sockets) {
      const socketBase = new Mesh(new CylinderGeometry(1.25, 1.65, 1, 8), darkStone);
      const platformTop =
        definition.platformCenterOffsetYMeters + definition.platformHeightMeters / 2;
      socketBase.position.set(socket.position.x, platformTop + 0.5, socket.position.z);
      socketBase.castShadow = true;
      group.add(socketBase);
      const socketGlow = new Mesh(new OctahedronGeometry(0.45, 0), glow);
      socketGlow.position.set(socket.position.x, platformTop + 1.25, socket.position.z);
      group.add(socketGlow);
    }

    this.#scene.add(group);
  }

  #buildSilhouettes(beaconHaloMaterial: MeshBasicMaterial): void {
    const registry: Readonly<Record<string, SilhouetteArchetypeDescriptor>> =
      ARRIVAL_SLICE_DEFINITION.visualArchetypes.silhouette;
    const generators: Readonly<Record<string, SilhouetteGenerator>> = this.#silhouetteGenerators;
    for (const silhouette of ARRIVAL_SLICE_DEFINITION.content.distantSilhouettes) {
      const archetype = registry[silhouette.archetype];
      if (archetype === undefined) {
        throw new Error(`Unknown silhouette archetype '${silhouette.archetype}'.`);
      }
      const generator = generators[archetype.generator];
      if (generator === undefined) {
        throw new Error(`Unknown silhouette generator '${archetype.generator}'.`);
      }
      this.#scene.add(this.#createSilhouette(silhouette, generator, beaconHaloMaterial));
    }
    for (let index = 0; index < 13; index += 1) {
      const cloud = new Group();
      const random = seededRandom(ARRIVAL_SLICE_DEFINITION.seed + index * 71);
      cloud.position.set((random() - 0.5) * 330, 38 + random() * 32, -70 - random() * 180);
      for (let puff = 0; puff < 4; puff += 1) {
        const sphere = new Mesh(
          new SphereGeometry(7 + random() * 8, 8, 6),
          new MeshBasicMaterial({
            color: '#dae4d9',
            transparent: true,
            opacity: 0.18,
            depthWrite: false,
          }),
        );
        sphere.position.set((puff - 1.5) * 8, random() * 3, (random() - 0.5) * 8);
        sphere.scale.y = 0.42;
        cloud.add(sphere);
      }
      this.#scene.add(cloud);
    }
  }

  #createSilhouette(
    definition: DistantSilhouetteDescriptor,
    generator: SilhouetteGenerator,
    haloMaterial: MeshBasicMaterial,
  ): Group {
    const anchor = ARRIVAL_SLICE_DEFINITION.anchors.find(
      (candidate) => candidate.id === definition.anchorId,
    );
    if (anchor === undefined) {
      throw new Error(
        `Silhouette '${definition.id}' references unknown anchor '${definition.anchorId}'.`,
      );
    }
    const group = new Group();
    group.name = definition.id;
    group.position.copy(toVector3(anchor.position));
    const material = new MeshStandardMaterial({
      color: definition.palette.primary,
      emissive: definition.palette.shadow,
      emissiveIntensity: 0.12,
      roughness: 0.98,
    });
    generator({ definition, group, material, haloMaterial });
    return group;
  }

  #buildForestBasinSilhouette({ group, material }: SilhouetteGeneratorContext): void {
    for (let index = 0; index < 11; index += 1) {
      const tree = new Mesh(new ConeGeometry(4 + (index % 3) * 2, 18 + index * 1.2, 6), material);
      tree.position.set((index - 5) * 7, (index % 4) * 2, Math.abs(index - 5) * 2);
      group.add(tree);
    }
  }

  #buildWindCanyonSilhouette({ group, material }: SilhouetteGeneratorContext): void {
    for (let index = 0; index < 5; index += 1) {
      const mesa = new Mesh(new CylinderGeometry(6, 12, 32 + index * 5, 7), material);
      mesa.position.set((index - 2) * 15, index * 2, Math.abs(index - 2) * 4);
      group.add(mesa);
    }
  }

  #buildSkyRuinSilhouette({ group, material }: SilhouetteGeneratorContext): void {
    const island = new Mesh(new IcosahedronGeometry(22, 1), material);
    island.scale.set(1.25, 0.38, 0.85);
    group.add(island);
    for (let index = 0; index < 4; index += 1) {
      const tower = new Mesh(new BoxGeometry(3.5, 28 + index * 9, 3.5), material);
      tower.position.set((index - 1.5) * 10, 16 + index * 3, (index % 2) * 5);
      group.add(tower);
    }
  }

  #buildBeaconSpireSilhouette({ group, material, haloMaterial }: SilhouetteGeneratorContext): void {
    const spire = new Mesh(new CylinderGeometry(1.8, 7, 70, 7), material);
    spire.position.y = 28;
    group.add(spire);
    const halo = new Mesh(new TorusGeometry(10, 0.65, 8, 40), haloMaterial);
    halo.position.y = 65;
    halo.rotation.x = Math.PI / 2;
    group.add(halo);
  }

  #buildEchoShards(): void {
    for (const shard of ARRIVAL_ECHO_SHARDS) {
      const group = new Group();
      group.position.set(shard.position.x, shard.position.y, shard.position.z);

      const accentColor = new Color(shard.accentColor);
      const coreMaterial = new MeshStandardMaterial({
        color: accentColor,
        emissive: accentColor,
        emissiveIntensity: 2.4,
        roughness: 0.16,
        metalness: 0.25,
      });
      const core = new Mesh(new OctahedronGeometry(0.42, 0), coreMaterial);
      core.castShadow = true;
      group.add(core);
      const halo = new Mesh(new TorusGeometry(0.72, 0.055, 8, 40), coreMaterial);
      halo.rotation.x = Math.PI / 2.4;
      group.add(halo);
      // Emissive-only on purpose: three extra point lights cost real fragment
      // work on integrated GPUs, and the glowing halo already reads at distance.
      this.#resonanceMaterials.push(coreMaterial);

      this.#echoShardGroups.set(shard.key, group);
      this.#echoShardBaseY.set(shard.key, shard.position.y);
      this.#scene.add(group);
    }
  }

  #buildBurstPool(): void {
    const geometry = new TorusGeometry(0.5, 0.06, 8, 36);
    for (let index = 0; index < 6; index += 1) {
      const material = new MeshBasicMaterial({
        color: COLOR.resonance,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new Mesh(geometry, material);
      mesh.rotation.x = Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.#scene.add(mesh);
      this.#bursts.push({ mesh, age: BURST_LIFETIME_SECONDS });
    }
  }

  #spawnBurst(position: Vec3, color: Color): void {
    const burst = this.#bursts.find(({ age }) => age >= BURST_LIFETIME_SECONDS);
    if (burst === undefined) return;
    burst.age = 0;
    burst.mesh.position.set(position.x, position.y, position.z);
    (burst.mesh.material as MeshBasicMaterial).color.copy(color);
    burst.mesh.visible = true;
  }

  // Awakening the Loom is the world's answer: the sky settles into dusk gold,
  // the fog warms, the sun rests, and the distant Beacon finally ignites.
  #updateFinale(deltaSeconds: number): void {
    const targetBlend = this.#objective.loomAwakened ? 1 : 0;
    if (this.#finaleBlend === 0 && targetBlend === 0) return;
    if (this.#finaleBlend !== targetBlend) {
      const step = deltaSeconds / (FINALE_BLEND_SECONDS * 0.45);
      this.#finaleBlend = MathUtils.clamp(
        this.#finaleBlend + Math.sign(targetBlend - this.#finaleBlend) * step,
        0,
        1,
      );
    }
    const eased = this.#finaleBlend * this.#finaleBlend * (3 - 2 * this.#finaleBlend);

    this.#finaleBlendUniform.value = eased;
    this.#fog.color.copy(COLOR.skyTop).lerp(COLOR.finaleFog, eased);
    this.#background.copy(COLOR.skyHorizon).lerp(COLOR.finaleSkyHorizon, eased);
    this.#sun.intensity = MathUtils.lerp(4.2, 2.7, eased);
    this.#hemisphere.intensity = MathUtils.lerp(2.5, 1.8, eased);
    this.#beaconHaloMaterial.color
      .set(BEACON_HALO_COLOR_DORMANT)
      .lerp(BEACON_HALO_COLOR_LIT, eased);
  }

  #updateBursts(deltaSeconds: number, motionScale: number): void {
    for (const burst of this.#bursts) {
      if (burst.age >= BURST_LIFETIME_SECONDS) continue;
      burst.age += deltaSeconds * Math.max(motionScale, 0.05);
      const progress = Math.min(burst.age / BURST_LIFETIME_SECONDS, 1);
      const eased = 1 - (1 - progress) * (1 - progress);
      burst.mesh.scale.setScalar(0.6 + eased * 6.5);
      (burst.mesh.material as MeshBasicMaterial).opacity = (1 - progress) * 0.85;
      if (progress >= 1) burst.mesh.visible = false;
    }
  }

  #buildScatter(): void {
    const scatterDescriptors = ARRIVAL_SLICE_DEFINITION.content.arrivalShore.scatter;
    const registry: Readonly<Record<string, ScatterArchetypeDescriptor>> =
      ARRIVAL_SLICE_DEFINITION.visualArchetypes.scatter;
    const generators: Readonly<Record<string, ScatterGenerator>> = this.#scatterGenerators;
    const regionTiers = ENVIRONMENT_SCATTER_REGIONS.map(() => ({
      near: new Group(),
      far: new Group(),
    }));
    for (const descriptor of scatterDescriptors) {
      const archetype = registry[descriptor.archetype];
      if (archetype === undefined) {
        throw new Error(`Unknown scatter archetype '${descriptor.archetype}'.`);
      }
      const generator = generators[archetype.generator];
      if (generator === undefined) {
        throw new Error(`Unknown scatter generator '${archetype.generator}'.`);
      }
      // Each descriptor draws from its own stream (#1). Sharing one generator-
      // order-dependent stream made every scatter shift when any earlier one
      // changed its count.
      const visual = generator(
        descriptor,
        createSeededRandomStream(
          ARRIVAL_SLICE_DEFINITION.seed,
          descriptor.id,
          descriptor.seedOffset,
        ),
      );
      visual.name = archetype.id;
      if (!isInstancedMesh(visual)) {
        this.#scene.add(visual);
        continue;
      }
      // The near tier of each region keeps exactly the placements the generator
      // produced; the far tier thins those same placements, so the swap never
      // jumps to a second, unrelated set.
      const bands = partitionInstancedScatter(
        visual,
        ENVIRONMENT_SCATTER_REGIONS,
        ENVIRONMENT_FAR_SCATTER_STRIDE,
      );
      bands.forEach((band, index) => {
        const tiers = regionTiers[index];
        if (band === null || tiers === undefined) return;
        tiers.near.add(band.near);
        tiers.far.add(band.far);
      });
    }
    ENVIRONMENT_SCATTER_REGIONS.forEach((region, index) => {
      const tiers = regionTiers[index];
      if (tiers === undefined) return;
      const environment = createDistanceTierEnvironment({
        center: region.center,
        near: tiers.near,
        far: tiers.far,
        nearDistance: region.nearDistance,
        farDistance: region.farDistance,
      });
      this.#environmentLods.push(environment);
      this.#scene.add(environment.group);
    });
  }

  #createRockScatter(descriptor: ScatterDescriptor, random: () => number): InstancedMesh {
    const rockGeometry = new IcosahedronGeometry(1, 1);
    const rockMaterial = new MeshStandardMaterial({ color: COLOR.rock, roughness: 0.96 });
    const rocks = new InstancedMesh(rockGeometry, rockMaterial, descriptor.count);
    const transform = new Matrix4();
    const rotation = new Quaternion();
    const scale = new Vector3();
    const position = new Vector3();
    const up = new Vector3(0, 1, 0);
    for (let index = 0; index < descriptor.count; index += 1) {
      let x = (random() - 0.5) * descriptor.radiusMeters * 2;
      const z = -15 + random() * descriptor.radiusMeters * 2;
      if (Math.abs(x) < 13) x += x < 0 ? -15 : 15;
      const y = arrivalTerrainHeight(x, z);
      position.set(x, y + 0.4, z);
      rotation.setFromAxisAngle(up, random() * Math.PI * 2);
      const size =
        descriptor.minimumScale + random() * (descriptor.maximumScale - descriptor.minimumScale);
      scale.set(size * (0.7 + random() * 0.7), size, size * (0.75 + random() * 0.5));
      transform.compose(position, rotation, scale);
      rocks.setMatrixAt(index, transform);
    }
    rocks.instanceMatrix.setUsage(DynamicDrawUsage);
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    return rocks;
  }

  #createCoralScatter(descriptor: ScatterDescriptor, random: () => number): InstancedMesh {
    const coralGeometry = new ConeGeometry(0.22, 1.8, 5);
    const coralMaterial = new MeshStandardMaterial({
      color: COLOR.coral,
      emissive: '#5e2e39',
      emissiveIntensity: 0.22,
      roughness: 0.75,
    });
    const coral = new InstancedMesh(coralGeometry, coralMaterial, descriptor.count);
    const transform = new Matrix4();
    const rotation = new Quaternion();
    const scale = new Vector3();
    const position = new Vector3();
    const up = new Vector3(0, 1, 0);
    for (let index = 0; index < descriptor.count; index += 1) {
      let x = (random() - 0.5) * descriptor.radiusMeters * 2;
      const z = 89 + random() * descriptor.radiusMeters;
      if (Math.abs(x) < 6) x += x < 0 ? -8 : 8;
      const y = arrivalTerrainHeight(x, z);
      const size =
        descriptor.minimumScale + random() * (descriptor.maximumScale - descriptor.minimumScale);
      position.set(x, y + size * 0.75, z);
      rotation.setFromAxisAngle(up, random() * Math.PI * 2);
      scale.set(size * 0.7, size, size * 0.7);
      transform.compose(position, rotation, scale);
      coral.setMatrixAt(index, transform);
    }
    coral.castShadow = true;
    coral.receiveShadow = true;
    return coral;
  }

  #createReedScatter(descriptor: ScatterDescriptor, random: () => number): InstancedMesh {
    return createStylizedGrassField({
      count: descriptor.count,
      time: this.#waterTime,
      heightAt: arrivalTerrainHeight,
      random,
      placement: {
        centerX: 0,
        centerZ: 82,
        radiusX: descriptor.radiusMeters,
        radiusZ: descriptor.radiusMeters,
      },
      clearPath: true,
      minTerrainHeight: 0.5,
      maxTerrainHeight: 8.5,
      minBladeHeight: descriptor.minimumScale,
      maxBladeHeight: descriptor.maximumScale,
      minBladeWidth: 0.06,
      maxBladeWidth: 0.11,
      dirtInfluence: 0.55,
    });
  }

  #createGrassScatter(descriptor: ScatterDescriptor, random: () => number): InstancedMesh {
    return createStylizedGrassField({
      count: descriptor.count,
      time: this.#waterTime,
      heightAt: arrivalTerrainHeight,
      random,
      placement: {
        centerX: 0,
        centerZ: 62,
        radiusX: descriptor.radiusMeters,
        radiusZ: descriptor.radiusMeters,
      },
      clearPath: true,
      minTerrainHeight: 2.1,
      maxTerrainHeight: 12.8,
      minBladeHeight: descriptor.minimumScale,
      maxBladeHeight: descriptor.maximumScale,
    });
  }

  #createMeadowScatter(descriptor: ScatterDescriptor, random: () => number): InstancedMesh {
    return createStylizedGrassField({
      count: descriptor.count,
      time: this.#waterTime,
      heightAt: arrivalTerrainHeight,
      random,
      radiusMeters: descriptor.radiusMeters,
      minBladeHeight: descriptor.minimumScale,
      maxBladeHeight: descriptor.maximumScale,
    });
  }

  #createLaunchGrassScatter(descriptor: ScatterDescriptor, random: () => number): InstancedMesh {
    return createStylizedGrassField({
      count: descriptor.count,
      time: this.#waterTime,
      heightAt: arrivalTerrainHeight,
      random,
      placement: {
        centerX: ARRIVAL_POND.centerX,
        centerZ: ARRIVAL_POND.centerZ,
        radiusX: descriptor.radiusMeters * 0.875,
        radiusZ: descriptor.radiusMeters,
        excludeRadiusX: ARRIVAL_POND.radiusX * 0.78,
        excludeRadiusZ: ARRIVAL_POND.radiusZ * 0.78,
        edgeSoftness: 0.3,
      },
      clearPath: true,
      minTerrainHeight: ARRIVAL_POND.bedY + 0.05,
      maxTerrainHeight: 3,
      minBladeHeight: descriptor.minimumScale,
      maxBladeHeight: descriptor.maximumScale,
      minBladeWidth: 0.05,
      maxBladeWidth: 0.085,
      dirtInfluence: 0.08,
    });
  }

  #buildAvatar(): void {
    const visual = this.#proceduralAvatar;
    visual.position.y = AVATAR_VISUAL_VERTICAL_OFFSET_METERS;
    const bodyMaterial = new MeshPhysicalMaterial({
      color: '#f0a46f',
      roughness: 0.52,
      clearcoat: 0.25,
    });
    const mantleMaterial = new MeshStandardMaterial({
      color: '#205e68',
      emissive: '#153f48',
      emissiveIntensity: 0.35,
      roughness: 0.68,
      side: DoubleSide,
    });
    const glow = new MeshStandardMaterial({
      color: COLOR.resonance,
      emissive: COLOR.resonance,
      emissiveIntensity: 3,
      roughness: 0.18,
    });
    const body = new Mesh(new CapsuleGeometry(0.38, 0.86, 6, 12), bodyMaterial);
    body.position.y = 0.08;
    body.castShadow = true;
    visual.add(body);
    const head = new Mesh(new SphereGeometry(0.36, 16, 10), bodyMaterial);
    head.position.y = 0.97;
    head.castShadow = true;
    visual.add(head);
    const mantle = new Mesh(new ConeGeometry(0.72, 1.25, 5, 1, true), mantleMaterial);
    mantle.position.set(0, 0.25, 0.24);
    mantle.rotation.x = 0.16;
    visual.add(mantle);
    const mark = new Mesh(new OctahedronGeometry(0.12, 0), glow);
    mark.position.set(0, 0.38, -0.39);
    visual.add(mark);
    const scarf = new Mesh(new PlaneGeometry(0.28, 1.8, 1, 4), mantleMaterial);
    scarf.position.set(0.35, 0.45, 0.55);
    scarf.rotation.set(-0.25, 0, -0.12);
    visual.add(scarf);
    this.#avatar.add(visual);
    this.#scene.add(this.#avatar);
  }

  #loadRobotAvatar(): void {
    void import('./RobotAvatar')
      .then(({ loadRobotAvatar }) => {
        if (this.#disposed) return;
        return loadRobotAvatar(ROBOT_AVATAR_URL);
      })
      .then((robotAvatar) => {
        if (robotAvatar === undefined) return;
        if (this.#disposed) {
          robotAvatar.dispose();
          return;
        }

        this.#robotAvatar = robotAvatar;
        this.#avatar.add(robotAvatar.visual);
        robotAvatar.update(
          this.#avatarAnimation,
          Math.hypot(this.#playerVelocity.x, this.#playerVelocity.z),
          0,
        );
        this.#proceduralAvatar.visible = false;
        this.#avatarLoadStatus = 'ready';
      })
      .catch(() => {
        this.#showAvatarFallback();
      });
  }

  #showAvatarFallback(): void {
    if (this.#disposed) return;
    this.#robotAvatar?.dispose();
    this.#robotAvatar = null;
    this.#avatarLoadStatus = 'fallback';
    this.#proceduralAvatar.visible = true;
  }

  #buildDust(): { points: Points; base: Float32Array } {
    const random = seededRandom(ARRIVAL_SLICE_DEFINITION.seed + 0x77aa);
    const positions = new Float32Array(480 * 3);
    for (let index = 0; index < 480; index += 1) {
      const offset = index * 3;
      positions[offset] = (random() - 0.5) * 170;
      positions[offset + 1] = 2 + random() * 20;
      positions[offset + 2] = -20 + random() * 160;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const points = new Points(
      geometry,
      new PointsMaterial({
        color: '#d9f6de',
        size: 0.16,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    this.#scene.add(points);
    return { points, base: positions.slice() };
  }

  #animateDust(elapsedSeconds: number, motionScale: number): void {
    const attribute = this.#dust.geometry.getAttribute('position') as BufferAttribute;
    const positions = attribute.array as Float32Array;
    for (let index = 0; index < positions.length; index += 3) {
      const baseX = this.#dustBase[index] ?? 0;
      const baseY = this.#dustBase[index + 1] ?? 0;
      positions[index] = baseX + Math.sin(elapsedSeconds * 0.16 + index) * 0.8 * motionScale;
      positions[index + 1] =
        baseY + Math.sin(elapsedSeconds * 0.23 + index * 0.2) * 0.6 * motionScale;
    }
    attribute.needsUpdate = true;
  }

  #recordMetrics(deltaSeconds: number): void {
    this.#frameAccumulator += deltaSeconds;
    this.#frameSamples += 1;
    if (this.#frameAccumulator < 0.5) return;
    this.#metrics = {
      fps: Math.round(this.#frameSamples / this.#frameAccumulator),
      frameTimeMs: Math.round((this.#frameAccumulator / this.#frameSamples) * 10_000) / 10,
      drawCalls: this.#renderer.info.render.calls,
      triangles: this.#renderer.info.render.triangles,
      environmentLod: this.#environmentLod,
    };
    this.#frameAccumulator = 0;
    this.#frameSamples = 0;
  }

  readonly #resize = (): void => {
    const width = Math.max(1, this.#container.clientWidth);
    const height = Math.max(1, this.#container.clientHeight);
    const aspect = width / height;
    this.#camera.aspect = aspect;
    this.#camera.updateProjectionMatrix();
    this.#scenicCamera.aspect = aspect;
    this.#scenicCamera.updateProjectionMatrix();
    this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.#renderer.setSize(width, height, false);
  };

  readonly #onContextLost = (event: Event): void => {
    event.preventDefault();
    this.#contextLost = true;
  };

  readonly #onContextRestored = (): void => {
    this.#contextLost = false;
    this.#renderer.toneMapping = CineonToneMapping;
    this.#renderer.toneMapping = ACESFilmicToneMapping;
  };
}
