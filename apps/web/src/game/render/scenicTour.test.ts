import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import {
  ARRIVAL_ECHO_SHARDS,
  ARRIVAL_SLICE_DEFINITION,
  ARRIVAL_SLICE_POSITIONS,
  arrivalTerrainHeight,
} from '@vibes/world';
import { describe, expect, it } from 'vitest';

import {
  SCENIC_TOUR_SHOTS,
  SCENIC_TOUR_TOTAL_DURATION_SECONDS,
  clampScenicShotIndex,
  getScenicShotStaticPose,
  getScenicTourShot,
  sampleScenicShotPose,
  sampleScenicTour,
} from './scenicTour';

const MINIMUM_TERRAIN_CLEARANCE_METERS = 3.5;
const MINIMUM_WATER_CLEARANCE_METERS = 2;
const VIEWPORT_ASPECTS = [4 / 3, 16 / 9, 21 / 9] as const;

describe('scenicTour', () => {
  it('anchors every shot to an authored Arrival Slice anchor with positive duration', () => {
    const anchorIds = new Set(ARRIVAL_SLICE_DEFINITION.anchors.map(({ id }) => id));
    const shotIds = new Set<string>();

    expect(SCENIC_TOUR_SHOTS.length).toBeGreaterThanOrEqual(3);
    expect(SCENIC_TOUR_TOTAL_DURATION_SECONDS).toBeGreaterThan(0);

    for (const shot of SCENIC_TOUR_SHOTS) {
      expect(anchorIds.has(shot.anchorId)).toBe(true);
      expect(shotIds.has(shot.id)).toBe(false);
      shotIds.add(shot.id);
      expect(shot.durationSeconds).toBeGreaterThan(0);
      expect(shot.fov).toBeGreaterThan(35);
      expect(shot.fov).toBeLessThan(85);
      expect(shot.staticProgress).toBeGreaterThanOrEqual(0);
      expect(shot.staticProgress).toBeLessThanOrEqual(1);
    }
  });

  it('keeps every camera sample clear of terrain, water, and Loom geometry', () => {
    for (const shot of SCENIC_TOUR_SHOTS) {
      for (let step = 0; step <= 40; step += 1) {
        const pose = sampleScenicShotPose(shot, step / 40);
        const groundHeight = arrivalTerrainHeight(pose.position.x, pose.position.z);

        expect(
          pose.position.y - groundHeight,
          `${shot.id} step ${String(step)} terrain clearance`,
        ).toBeGreaterThanOrEqual(MINIMUM_TERRAIN_CLEARANCE_METERS);
        expect(pose.position.y).toBeGreaterThanOrEqual(MINIMUM_WATER_CLEARANCE_METERS);

        // Stay outside the Loom ring/pillar envelope whenever at ring altitude.
        const horizontalLoomDistance = Math.hypot(
          pose.position.x - ARRIVAL_SLICE_POSITIONS.loom.x,
          pose.position.z - ARRIVAL_SLICE_POSITIONS.loom.z,
        );
        if (pose.position.y < 24.5) {
          expect(horizontalLoomDistance).toBeGreaterThan(15);
        }
      }
    }
  });

  it('never frames any hidden Echo Shard across standard and ultrawide viewports', () => {
    const viewProjection = new Matrix4();
    const frustum = new Frustum();
    const shardPoint = new Vector3();

    for (const shot of SCENIC_TOUR_SHOTS) {
      for (let step = 0; step <= 40; step += 1) {
        const pose = sampleScenicShotPose(shot, step / 40);
        for (const aspect of VIEWPORT_ASPECTS) {
          const camera = new PerspectiveCamera(pose.fov, aspect, 0.1, 700);
          camera.position.set(pose.position.x, pose.position.y, pose.position.z);
          camera.lookAt(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
          camera.updateMatrixWorld();
          viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
          frustum.setFromProjectionMatrix(viewProjection);

          for (const shard of ARRIVAL_ECHO_SHARDS) {
            shardPoint.set(shard.position.x, shard.position.y, shard.position.z);
            expect(
              frustum.containsPoint(shardPoint),
              `${shot.id} step ${String(step)} aspect ${aspect.toFixed(2)} must not expose ${shard.key}`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it('progresses monotonically through one finite pass and completes cleanly', () => {
    const start = sampleScenicTour(0);
    expect(start.completed).toBe(false);
    expect(start.shotIndex).toBe(0);
    expect(start.shotProgress).toBe(0);
    expect(start.pose.position).toEqual(SCENIC_TOUR_SHOTS[0].startPosition);

    const negative = sampleScenicTour(-5);
    expect(negative.completed).toBe(false);
    expect(negative.shotIndex).toBe(0);

    const nanSample = sampleScenicTour(Number.NaN);
    expect(nanSample.completed).toBe(false);
    expect(nanSample.shotIndex).toBe(0);

    const secondShotStart = sampleScenicTour(SCENIC_TOUR_SHOTS[0].durationSeconds + 0.01);
    expect(secondShotStart.completed).toBe(false);
    expect(secondShotStart.shotIndex).toBe(1);

    const lastShotMid = sampleScenicTour(SCENIC_TOUR_TOTAL_DURATION_SECONDS - 1);
    expect(lastShotMid.completed).toBe(false);
    expect(lastShotMid.shotIndex).toBe(SCENIC_TOUR_SHOTS.length - 1);

    const complete = sampleScenicTour(SCENIC_TOUR_TOTAL_DURATION_SECONDS);
    expect(complete.completed).toBe(true);
    expect(complete.shotIndex).toBe(SCENIC_TOUR_SHOTS.length - 1);
    expect(complete.totalProgress).toBe(1);

    const pastEnd = sampleScenicTour(SCENIC_TOUR_TOTAL_DURATION_SECONDS + 10);
    expect(pastEnd.completed).toBe(true);
    expect(pastEnd.shotIndex).toBe(SCENIC_TOUR_SHOTS.length - 1);
  });

  it('clamps reduced-motion static shot indices and returns stationary poses', () => {
    expect(clampScenicShotIndex(-3)).toBe(0);
    expect(clampScenicShotIndex(Number.NaN)).toBe(0);
    expect(clampScenicShotIndex(99)).toBe(SCENIC_TOUR_SHOTS.length - 1);

    const shot = getScenicTourShot(2);
    expect(shot.index).toBe(2);
    expect(shot.shot.id).toBe(SCENIC_TOUR_SHOTS[2].id);

    const firstRead = getScenicShotStaticPose(1);
    const secondRead = getScenicShotStaticPose(1);
    expect(firstRead).toEqual(secondRead);
  });
});
