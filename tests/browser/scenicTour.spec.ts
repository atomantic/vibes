import { expect, test as base, type Page } from '@playwright/test';

interface VibesTestHook {
  readonly ready: boolean;
  readonly tick: number;
  readonly position: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };
  readonly yaw: number;
  readonly camera: {
    readonly yaw: number;
    readonly pitch: number;
  };
  readonly acknowledgedInput: {
    readonly sequence: number;
    readonly moveX: number;
    readonly moveZ: number;
    readonly lookYaw: number;
  };
  readonly setCamera?: (yaw: number, pitch: number) => void;
  readonly frames: number;
  readonly contextLost: boolean;
  readonly paused: boolean;
  readonly renderCamera: {
    readonly mode: 'gameplay' | 'scenic';
    readonly aspect: number;
    readonly position: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
    };
    readonly gameplayPosition: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
    };
  };
  readonly scenicTour: {
    readonly active: boolean;
    readonly shotIndex: number;
    readonly shotCount: number;
    readonly shotId: string | null;
    readonly elapsedSeconds: number;
  };
}

interface PageErrorCapture {
  readonly pageErrors: string[];
}

const ARRIVAL_SAVE_KEY = 'vibes.arrival-slice.save.v1';
const SETTINGS_KEY = 'vibes.player-settings.v1';

const test = base.extend<PageErrorCapture>({
  pageErrors: [
    async ({ page }, use) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => {
        pageErrors.push(error.message);
      });

      await use(pageErrors);

      expect(pageErrors, 'The game emitted an uncaught page error').toEqual([]);
    },
    { auto: true },
  ],
});

async function enterWorld(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(
    () => {
      const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
        .__VIBES_TEST__;
      return hook?.ready === true;
    },
    undefined,
    { timeout: 45_000 },
  );
  await expect(page.getByRole('status')).toHaveText('World ready');
  await page.keyboard.press('Enter');
  await expect(page.locator('.objective-card')).toBeVisible();
}

async function readHook(page: Page): Promise<VibesTestHook> {
  return page.evaluate(() => {
    const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
      .__VIBES_TEST__;
    if (hook === undefined) throw new Error('window.__VIBES_TEST__ is unavailable');
    return {
      ready: hook.ready,
      tick: hook.tick,
      position: { ...hook.position },
      yaw: hook.yaw,
      camera: { ...hook.camera },
      acknowledgedInput: { ...hook.acknowledgedInput },
      frames: hook.frames,
      contextLost: hook.contextLost,
      paused: hook.paused,
      renderCamera: {
        mode: hook.renderCamera.mode,
        aspect: hook.renderCamera.aspect,
        position: { ...hook.renderCamera.position },
        gameplayPosition: { ...hook.renderCamera.gameplayPosition },
      },
      scenicTour: { ...hook.scenicTour },
    };
  });
}

async function waitForFrames(page: Page, deltaFrames: number): Promise<VibesTestHook> {
  const before = await readHook(page);
  await page.waitForFunction(
    ({ targetFrames }) => {
      const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
        .__VIBES_TEST__;
      return Boolean(hook && hook.frames >= targetFrames);
    },
    { targetFrames: before.frames + deltaFrames },
  );
  return readHook(page);
}

const gameplayOverlaySelectors = [
  '.brand-lockup',
  '.objective-card',
  '.landmark-compass',
  '.crosshair',
  '.control-hint',
] as const;

test('preserves state, gameplay camera, mute setting, and input isolation across scenic tour and resume', async ({
  page,
}) => {
  await enterWorld(page);

  // Advance simulation slightly and establish a non-default camera angle and muted audio.
  await page.waitForFunction(() => {
    const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
      .__VIBES_TEST__;
    return Boolean(hook && hook.tick >= 2);
  });
  await page.evaluate(() => {
    const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
      .__VIBES_TEST__;
    hook?.setCamera?.(-0.15, -0.26);
  });
  // Wait for the gameplay camera's exponential follow lerp to settle regardless of browser FPS.
  await page.waitForFunction(() => {
    const globals = globalThis as typeof globalThis & {
      __VIBES_TEST__?: VibesTestHook;
      __VIBES_SETTLE_CAM__?: { x: number; y: number; z: number; frames: number };
    };
    const hook = globals.__VIBES_TEST__;
    if (hook === undefined) return false;
    const current = hook.renderCamera.gameplayPosition;
    const previous = globals.__VIBES_SETTLE_CAM__;
    if (previous !== undefined && hook.frames > previous.frames) {
      const moved = Math.hypot(
        current.x - previous.x,
        current.y - previous.y,
        current.z - previous.z,
      );
      globals.__VIBES_SETTLE_CAM__ = { ...current, frames: hook.frames };
      return moved < 0.015;
    }
    globals.__VIBES_SETTLE_CAM__ = { ...current, frames: hook.frames };
    return false;
  });
  await page.keyboard.press('KeyM');
  await expect(page.locator('.announcement')).toHaveText('Sound muted.');

  // Tour is strictly opt-in from pause, off on load.
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Sound/ })).not.toBeChecked();

  const timerBefore = await page.locator('.journey-timer').textContent();
  const saveBefore = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    ARRIVAL_SAVE_KEY,
  );
  const beforeTour = await readHook(page);

  // Stub a strongly deflected gamepad before starting the tour to prove gamepad input cannot leak.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          connected: true,
          axes: [1, -1, 0.9, -0.8],
          buttons: Array.from({ length: 12 }, () => ({ pressed: true, value: 1 })),
        },
      ],
    });
  });

  await page.getByRole('button', { name: 'Watch scenery' }).click();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();
  const exitButton = page.getByRole('button', { name: /Exit tour/ });
  await expect(exitButton).toBeVisible();
  await expect(exitButton).toBeFocused();

  await Promise.all(
    gameplayOverlaySelectors.map((selector) => expect(page.locator(selector)).toBeHidden()),
  );

  await page.waitForFunction(() => {
    const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
      .__VIBES_TEST__;
    return hook?.scenicTour.active === true && hook.renderCamera.mode === 'scenic';
  });
  const earlyTour = await readHook(page);

  // Hold movement, interact, HUD toggle, and diagnostics keys during the tour.
  await page.keyboard.down('KeyW');
  await page.keyboard.press('KeyD');
  await page.keyboard.press('KeyE');
  await page.keyboard.press('KeyH');
  await page.keyboard.press('F3');
  await waitForFrames(page, 2);
  const laterTour = await readHook(page);

  // Scenic camera travels while gameplay camera, avatar, tick, and camera angles stay untouched.
  const scenicTravel = Math.hypot(
    laterTour.renderCamera.position.x - earlyTour.renderCamera.position.x,
    laterTour.renderCamera.position.y - earlyTour.renderCamera.position.y,
    laterTour.renderCamera.position.z - earlyTour.renderCamera.position.z,
  );
  expect(scenicTravel).toBeGreaterThan(0.05);
  expect(laterTour.paused).toBe(true);
  expect(laterTour.tick).toBe(beforeTour.tick);
  expect(laterTour.position).toEqual(beforeTour.position);
  expect(laterTour.yaw).toBe(beforeTour.yaw);
  expect(laterTour.camera).toEqual(beforeTour.camera);
  expect(laterTour.renderCamera.gameplayPosition).toEqual(earlyTour.renderCamera.gameplayPosition);
  expect(
    Math.hypot(
      laterTour.renderCamera.gameplayPosition.x - beforeTour.renderCamera.gameplayPosition.x,
      laterTour.renderCamera.gameplayPosition.y - beforeTour.renderCamera.gameplayPosition.y,
      laterTour.renderCamera.gameplayPosition.z - beforeTour.renderCamera.gameplayPosition.z,
    ),
  ).toBeLessThan(0.05);

  // Exit via Escape returns to pause (does not auto-resume) while W is still held.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Resume journey/ })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toHaveCount(0);
  await expect(page.getByLabel('World diagnostics')).toHaveCount(0);

  // Re-enter and exit via the visible Exit tour button.
  await page.getByRole('button', { name: 'Watch scenery' }).click();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();
  await page.getByRole('button', { name: /Exit tour/ }).click();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();

  await page.waitForFunction(() => {
    const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
      .__VIBES_TEST__;
    return hook?.renderCamera.mode === 'gameplay';
  });
  const afterTour = await readHook(page);
  expect(afterTour.paused).toBe(true);
  expect(afterTour.tick).toBe(beforeTour.tick);
  expect(afterTour.position).toEqual(beforeTour.position);
  expect(afterTour.yaw).toBe(beforeTour.yaw);
  expect(afterTour.camera).toEqual(beforeTour.camera);
  expect(afterTour.renderCamera.mode).toBe('gameplay');
  expect(
    Math.hypot(
      afterTour.renderCamera.position.x - earlyTour.renderCamera.gameplayPosition.x,
      afterTour.renderCamera.position.y - earlyTour.renderCamera.gameplayPosition.y,
      afterTour.renderCamera.position.z - earlyTour.renderCamera.gameplayPosition.z,
    ),
  ).toBeLessThan(0.05);

  // Timer, save, and muted audio setting remain unchanged.
  expect(await page.locator('.journey-timer').textContent()).toBe(timerBefore);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), ARRIVAL_SAVE_KEY)).toBe(
    saveBefore,
  );
  await expect(page.getByRole('checkbox', { name: /Sound/ })).not.toBeChecked();
  expect(
    await page.evaluate((key) => {
      const parsed = JSON.parse(window.localStorage.getItem(key) ?? '{}') as {
        soundMuted?: boolean;
      };
      return parsed.soundMuted;
    }, SETTINGS_KEY),
  ).toBe(true);

  // Release stubbed gamepad before resuming; W was pressed only while disabled so resume must not drift.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });
  });

  await page.getByRole('button', { name: /Resume journey/ }).click();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toHaveCount(0);
  await expect(page.locator('.objective-card')).toBeVisible();
  await page.waitForFunction((previousTick) => {
    const hook = (globalThis as typeof globalThis & { __VIBES_TEST__?: VibesTestHook })
      .__VIBES_TEST__;
    return Boolean(hook && !hook.paused && hook.tick >= previousTick + 5);
  }, afterTour.tick);
  const resumed = await readHook(page);
  await page.keyboard.up('KeyW');

  expect(resumed.renderCamera.mode).toBe('gameplay');
  expect(resumed.camera).toEqual(beforeTour.camera);
  expect(
    Math.hypot(
      resumed.position.x - beforeTour.position.x,
      resumed.position.z - beforeTour.position.z,
    ),
  ).toBeLessThan(0.05);
  expect(
    Math.hypot(
      resumed.renderCamera.position.x - earlyTour.renderCamera.gameplayPosition.x,
      resumed.renderCamera.position.y - earlyTour.renderCamera.gameplayPosition.y,
      resumed.renderCamera.position.z - earlyTour.renderCamera.gameplayPosition.z,
    ),
  ).toBeLessThan(0.15);
});

test('ignores delayed pointer-lock release during tour entry and completes one finite pass to pause', async ({
  page,
}) => {
  await enterWorld(page);

  // Simulate active pointer lock before pausing so a delayed pointerlockchange release can race tour entry.
  await page.evaluate(() => {
    const canvas = document.querySelector("[data-testid='game-canvas']");
    let currentLock: Element | null = canvas;
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      get: () => currentLock,
    });
    document.dispatchEvent(new Event('pointerlockchange'));
    (
      globalThis as typeof globalThis & { __VIBES_RELEASE_LOCK__?: () => void }
    ).__VIBES_RELEASE_LOCK__ = () => {
      currentLock = null;
      document.dispatchEvent(new Event('pointerlockchange'));
    };
  });

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  const pausedTick = (await readHook(page)).tick;

  await page.getByRole('button', { name: 'Watch scenery' }).click();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();

  // Fire a delayed pointer-lock release after tour entry; tour must stay active and never auto-resume.
  await page.evaluate(() => {
    (
      globalThis as typeof globalThis & { __VIBES_RELEASE_LOCK__?: () => void }
    ).__VIBES_RELEASE_LOCK__?.();
  });
  await waitForFrames(page, 2);
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();
  expect((await readHook(page)).scenicTour.active).toBe(true);

  // Wait for natural one-pass completion back to the pause menu.
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toHaveCount(0);
  const completed = await readHook(page);
  expect(completed.paused).toBe(true);
  expect(completed.scenicTour.active).toBe(false);
  expect(completed.renderCamera.mode).toBe('gameplay');
  expect(completed.tick).toBe(pausedTick);
});

test('uses manually advanced stationary shots in reduced motion and preserves framing across resize', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterWorld(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Reduced motion/ })).toBeChecked();

  await page.getByRole('button', { name: 'Watch scenery' }).click();
  const tourRegion = page.getByRole('region', { name: 'Scenic tour controls' });
  const nextButton = page.getByRole('button', { name: 'Next view' });
  const exitButton = page.getByRole('button', { name: /Exit tour/ });
  await expect(tourRegion).toBeVisible();
  await expect(nextButton).toBeFocused();
  await expect(exitButton).toBeVisible();
  await expect(tourRegion).toContainText('1 / 4');

  // Stationary shot: position stays identical across rendered frames without auto-advancing.
  await waitForFrames(page, 1);
  const view1Initial = await readHook(page);
  const view1Later = await waitForFrames(page, 3);
  expect(view1Later.scenicTour.shotIndex).toBe(0);
  expect(view1Later.renderCamera.position).toEqual(view1Initial.renderCamera.position);

  // Resize preserves framing (camera aspect updates and controls remain on-screen and accessible).
  await page.setViewportSize({ width: 720, height: 540 });
  await expect
    .poll(async () => (await readHook(page)).renderCamera.aspect)
    .toBeCloseTo(720 / 540, 2);
  const narrowBarBox = await tourRegion.boundingBox();
  expect(narrowBarBox).not.toBeNull();
  if (narrowBarBox !== null) {
    expect(narrowBarBox.x).toBeGreaterThanOrEqual(0);
    expect(narrowBarBox.x + narrowBarBox.width).toBeLessThanOrEqual(720);
    expect(narrowBarBox.y + narrowBarBox.height).toBeLessThanOrEqual(540);
  }

  await page.setViewportSize({ width: 1100, height: 500 });
  await expect
    .poll(async () => (await readHook(page)).renderCamera.aspect)
    .toBeCloseTo(1100 / 500, 2);

  // Keyboard-advance through all remaining views; each shot is stationary and distinct.
  const seenPositions = [view1Initial.renderCamera.position];
  for (
    let expectedIndex = 1;
    expectedIndex < view1Initial.scenicTour.shotCount;
    expectedIndex += 1
  ) {
    await page.keyboard.press('Enter');
    await expect(tourRegion).toContainText(`${String(expectedIndex + 1)} / 4`);
    await waitForFrames(page, 1);
    const snapshot = await readHook(page);
    const afterWait = await waitForFrames(page, 2);
    expect(snapshot.scenicTour.shotIndex).toBe(expectedIndex);
    expect(afterWait.renderCamera.position).toEqual(snapshot.renderCamera.position);
    const previous = seenPositions[seenPositions.length - 1];
    if (previous !== undefined) {
      const distance = Math.hypot(
        snapshot.renderCamera.position.x - previous.x,
        snapshot.renderCamera.position.y - previous.y,
        snapshot.renderCamera.position.z - previous.z,
      );
      expect(distance).toBeGreaterThan(5);
    }
    seenPositions.push(snapshot.renderCamera.position);
  }

  // Final Next view completes the single pass and returns to pause rather than looping.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await expect(tourRegion).toHaveCount(0);
});

test('returns to a visible safe pause or recovery state on blur, tab hide, context loss, and render error', async ({
  page,
}) => {
  await enterWorld(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();

  // 1. Window blur exits tour to safe pause dialog.
  await page.getByRole('button', { name: 'Watch scenery' }).click();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
  });
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  expect((await readHook(page)).paused).toBe(true);

  // 2. Document visibility hidden exits tour to safe pause dialog.
  await page.getByRole('button', { name: 'Watch scenery' }).click();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  // 3. WebGL context loss exits tour to safe pause dialog.
  await page.getByRole('button', { name: 'Watch scenery' }).click();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();
  await page.evaluate(() => {
    document
      .querySelector("[data-testid='game-canvas']")
      ?.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  });
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();

  // Restore WebGL context before testing a runtime render exception.
  await page.evaluate(() => {
    document
      .querySelector("[data-testid='game-canvas']")
      ?.dispatchEvent(new Event('webglcontextrestored'));
  });

  // 4. Runtime renderer exception transitions cleanly to visible fatal recovery UI without uncaught errors.
  await page.getByRole('button', { name: 'Watch scenery' }).click();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toBeVisible();
  await page.evaluate(() => {
    const injectThrow = (
      proto: WebGLRenderingContext | WebGL2RenderingContext | undefined,
    ): void => {
      if (proto === undefined) return;
      Object.defineProperty(proto, 'clear', {
        configurable: true,
        value: () => {
          throw new Error('Simulated WebGL renderer failure during scenic tour');
        },
      });
    };
    injectThrow(globalThis.WebGL2RenderingContext?.prototype);
    injectThrow(globalThis.WebGLRenderingContext?.prototype);
  });

  await expect(page.getByRole('status')).toHaveText('World unavailable');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Resonance interrupted');
  await expect(alert).toContainText('Simulated WebGL renderer failure during scenic tour');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Scenic tour controls' })).toHaveCount(0);
});
