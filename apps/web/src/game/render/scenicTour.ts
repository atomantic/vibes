import {
  ARRIVAL_SLICE_IDS,
  ARRIVAL_SLICE_POSITIONS,
  type ArrivalSliceId,
  type Vec3,
} from '@vibes/world';

export interface ScenicCameraPose {
  readonly position: Vec3;
  readonly lookAt: Vec3;
  readonly fov: number;
}

export interface ScenicTourShot {
  readonly id: string;
  readonly label: string;
  readonly anchorId: ArrivalSliceId;
  readonly durationSeconds: number;
  readonly fov: number;
  readonly startPosition: Vec3;
  readonly endPosition: Vec3;
  readonly startLookAt: Vec3;
  readonly endLookAt: Vec3;
  readonly staticProgress: number;
}

export interface ScenicTourSample {
  readonly completed: boolean;
  readonly shotIndex: number;
  readonly shot: ScenicTourShot;
  readonly shotProgress: number;
  readonly totalProgress: number;
  readonly pose: ScenicCameraPose;
}

export type ScenicTourExitReason = 'user' | 'completed' | 'focus-loss' | 'interrupted';

const DEFAULT_SCENIC_FOV_DEGREES = 62;

function offsetFrom(anchor: Vec3, dx: number, dy: number, dz: number): Vec3 {
  return {
    x: anchor.x + dx,
    y: anchor.y + dy,
    z: anchor.z + dz,
  };
}

function smoothstep01(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped * clamped * (3 - 2 * clamped);
}

function lerp(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function lerpVec3(start: Vec3, end: Vec3, amount: number): Vec3 {
  return {
    x: lerp(start.x, end.x, amount),
    y: lerp(start.y, end.y, amount),
    z: lerp(start.z, end.z, amount),
  };
}

/**
 * Finite one-pass scenic route anchored to already-visible Arrival Shore,
 * Reveal Ridge, Loom exterior, and distant horizon landmarks. Every vantage
 * stays clear of terrain and avoids framing hidden Echo Shard locations.
 */
export const SCENIC_TOUR_SHOTS = [
  {
    id: 'arrival-coast',
    label: 'Arrival Coast',
    anchorId: ARRIVAL_SLICE_IDS.arrivalShore,
    durationSeconds: 4,
    fov: DEFAULT_SCENIC_FOV_DEGREES,
    startPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.arrivalShore, 6, 3.6, 22),
    endPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.arrivalShore, -8, 3.4, 28),
    startLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.arrivalShore, -34, 1.4, 30),
    endLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.arrivalShore, -46, 2.0, 22),
    staticProgress: 0.45,
  },
  {
    id: 'ridge-chime-overlook',
    label: 'Reveal Ridge & Chime',
    anchorId: ARRIVAL_SLICE_IDS.revealRidge,
    durationSeconds: 4,
    fov: DEFAULT_SCENIC_FOV_DEGREES,
    startPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.revealRidge, -14, 5.5, -6),
    endPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.revealRidge, -7, 4.5, -14),
    startLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.arrivalChime, -1, 1.2, -11),
    endLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, 1, 1.5, 12),
    staticProgress: 0.5,
  },
  {
    id: 'loom-exterior',
    label: 'The Loom Exterior',
    anchorId: ARRIVAL_SLICE_IDS.loom,
    durationSeconds: 4,
    fov: DEFAULT_SCENIC_FOV_DEGREES,
    startPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, -22, 7.5, 18),
    endPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, 18, 9, 17),
    startLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, 0, 3.8, 0),
    endLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, 0, 4.2, 0),
    staticProgress: 0.35,
  },
  {
    id: 'reach-horizons',
    label: 'Horizons of the Reach',
    anchorId: ARRIVAL_SLICE_IDS.stormglassSilhouette,
    durationSeconds: 4,
    fov: DEFAULT_SCENIC_FOV_DEGREES,
    startPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, 24, 9.5, 28),
    endPosition: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, 18, 11.5, 22),
    startLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, -14, 17, -30),
    endLookAt: offsetFrom(ARRIVAL_SLICE_POSITIONS.loom, -18, 20, -40),
    staticProgress: 0.5,
  },
] as const satisfies readonly [ScenicTourShot, ...ScenicTourShot[]];

export const SCENIC_TOUR_TOTAL_DURATION_SECONDS = SCENIC_TOUR_SHOTS.reduce(
  (total, shot) => total + shot.durationSeconds,
  0,
);

export function clampScenicShotIndex(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.min(SCENIC_TOUR_SHOTS.length - 1, Math.max(0, Math.trunc(index)));
}

export function getScenicTourShot(index: number): {
  readonly index: number;
  readonly shot: ScenicTourShot;
} {
  const clampedIndex = clampScenicShotIndex(index);
  return {
    index: clampedIndex,
    shot: SCENIC_TOUR_SHOTS[clampedIndex] ?? SCENIC_TOUR_SHOTS[0],
  };
}

export function sampleScenicShotPose(shot: ScenicTourShot, progress: number): ScenicCameraPose {
  const eased = smoothstep01(progress);
  return {
    position: lerpVec3(shot.startPosition, shot.endPosition, eased),
    lookAt: lerpVec3(shot.startLookAt, shot.endLookAt, eased),
    fov: shot.fov,
  };
}

export function getScenicShotStaticPose(index: number): ScenicCameraPose {
  const { shot } = getScenicTourShot(index);
  return sampleScenicShotPose(shot, shot.staticProgress);
}

export function sampleScenicTour(elapsedSeconds: number): ScenicTourSample {
  const clampedElapsed = Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? elapsedSeconds : 0;

  if (clampedElapsed >= SCENIC_TOUR_TOTAL_DURATION_SECONDS) {
    const lastIndex = SCENIC_TOUR_SHOTS.length - 1;
    const lastShot = SCENIC_TOUR_SHOTS[lastIndex] ?? SCENIC_TOUR_SHOTS[0];
    return {
      completed: true,
      shotIndex: lastIndex,
      shot: lastShot,
      shotProgress: 1,
      totalProgress: 1,
      pose: sampleScenicShotPose(lastShot, 1),
    };
  }

  let cursorSeconds = 0;
  for (let index = 0; index < SCENIC_TOUR_SHOTS.length - 1; index += 1) {
    const shot = SCENIC_TOUR_SHOTS[index] ?? SCENIC_TOUR_SHOTS[0];
    const shotEnd = cursorSeconds + shot.durationSeconds;
    if (clampedElapsed < shotEnd) {
      const shotProgress = (clampedElapsed - cursorSeconds) / shot.durationSeconds;
      return {
        completed: false,
        shotIndex: index,
        shot,
        shotProgress,
        totalProgress: clampedElapsed / SCENIC_TOUR_TOTAL_DURATION_SECONDS,
        pose: sampleScenicShotPose(shot, shotProgress),
      };
    }
    cursorSeconds = shotEnd;
  }

  const lastIndex = SCENIC_TOUR_SHOTS.length - 1;
  const lastShot = SCENIC_TOUR_SHOTS[lastIndex] ?? SCENIC_TOUR_SHOTS[0];
  const lastShotProgress = (clampedElapsed - cursorSeconds) / lastShot.durationSeconds;
  return {
    completed: false,
    shotIndex: lastIndex,
    shot: lastShot,
    shotProgress: lastShotProgress,
    totalProgress: clampedElapsed / SCENIC_TOUR_TOTAL_DURATION_SECONDS,
    pose: sampleScenicShotPose(lastShot, lastShotProgress),
  };
}
