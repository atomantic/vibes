// Startup fault card browser check, run by test/speedrun.mjs inside its headless Chrome.
// One title-first startup module (src/menu.js) is blocked at the network layer, so src/main.js never
// runs and only the inline startup guard in index.html can show the error card.
const BLOCKED = /\/src\/menu\.js(\?|$)/;

export async function runStartupFaultE2E({ cdp, baseUrl, pageErrors }) {
  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });
  const ev = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  };
  const errorsBefore = pageErrors.length;
  const t0 = Date.now();
  let blockedHits = 0;
  let activeBlockPattern = BLOCKED;
  let holdPattern = null;
  let heldRequests = [];
  let requestedPaths = null;

  cdp.on('Fetch.requestPaused', (params) => {
    const url = params.request.url;
    if (requestedPaths) {
      try { requestedPaths.push(new URL(url).pathname); } catch { /* ignore */ }
    }
    if (holdPattern && holdPattern.test(url)) {
      heldRequests.push(params.requestId);
    } else if (activeBlockPattern && activeBlockPattern.test(url)) {
      blockedHits++;
      cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'ConnectionReset' }).catch(() => {});
    } else {
      cdp.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
    }
  });

  try {
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await cdp.send('Page.navigate', { url: `${baseUrl}/?debug=1&title=1&autoquality=0&nomsaa=1&renderscale=0.5` });

    let shown = null;
    const start = Date.now();
    while (Date.now() - start < 60000) {
      shown = await ev(`(() => {
        const fault = document.getElementById('fault');
        if (!fault || fault.hidden) return null;
        return {
          title: document.getElementById('faultTitle')?.textContent || '',
          message: document.getElementById('faultMessage')?.textContent || '',
          detail: document.getElementById('faultDetail')?.textContent || '',
          loadingHidden: Boolean(document.getElementById('loading')?.hidden),
          hasReload: Boolean(document.getElementById('faultReload')),
          hasCopy: Boolean(document.getElementById('faultCopy')),
          activeId: document.activeElement?.id || '',
        };
      })()`);
      if (shown) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    check('Startup fault: error card shows when a startup module is blocked', Boolean(shown), `blocked requests=${blockedHits}`);
    if (shown) {
      check('Startup fault: card names the missing game file', /did not arrive/.test(shown.message), shown.message);
      check('Startup fault: loading screen is hidden behind the card', shown.loadingHidden);
      check('Startup fault: card has a Reload button', shown.hasReload);
      check('Startup fault: #faultReload receives focus automatically', shown.activeId === 'faultReload', shown.activeId);
      check('Startup fault: #faultDetail is populated with diagnostics', shown.detail.trim().length > 0, shown.detail);
      if (shown.hasReload && shown.hasCopy) {
        const sendTab = async (shift = false) => {
          await cdp.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'Tab',
            code: 'Tab',
            windowsVirtualKeyCode: 9,
            nativeVirtualKeyCode: 9,
            modifiers: shift ? 8 : 0,
          });
          await cdp.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'Tab',
            code: 'Tab',
            windowsVirtualKeyCode: 9,
            nativeVirtualKeyCode: 9,
            modifiers: shift ? 8 : 0,
          });
          return ev('document.activeElement?.id || ""');
        };
        const afterTab1 = await sendTab(false);
        const afterTab2 = await sendTab(false);
        const afterShiftTab = await sendTab(true);
        check(
          'Startup fault: Tab and Shift+Tab trap focus between #faultReload and #faultCopy',
          afterTab1 === 'faultCopy' && afterTab2 === 'faultReload' && afterShiftTab === 'faultCopy',
          `tab1=${afterTab1}, tab2=${afterTab2}, shiftTab=${afterShiftTab}`,
        );
      }
      if (shown.hasCopy) {
        const copyLabel = await ev(`(async () => {
          const btn = document.getElementById('faultCopy');
          btn.click();
          await new Promise((r) => setTimeout(r, 60));
          return btn.textContent || '';
        })()`);
        check('Startup fault: Copy details button responds with Copied or Selected', copyLabel === 'Copied' || copyLabel === 'Selected', copyLabel);
      }
    }
  } finally {
    await cdp.send('Fetch.disable').catch(() => {});
  }

  // The blocked download is the failure under test, so its console entries are expected, not run errors.
  pageErrors.splice(errorsBefore);
  check('Startup fault: the blocked module was intercepted', blockedHits > 0, `${blockedHits} hit(s)`);

  // --- Non-debug title-first deferred boot recovery E2E (no debug=1!) ---
  // Exercises the real default player path: title-first Sky Run without expeditionModules.js,
  // cross-tab storage callbacks while stage === 'running' && !expeditionReady, WebGL context
  // loss & restoration while ui === null, and deferred expedition import failure -> visible
  // recovery -> clean retry into gameplay.
  activeBlockPattern = null;
  requestedPaths = [];

  const sendTab = async (shift = false) => {
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9,
      modifiers: shift ? 8 : 0,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9,
      modifiers: shift ? 8 : 0,
    });
    return ev('({ id: document.activeElement?.id || "", inTitle: Boolean(document.getElementById("titleScreen")?.contains(document.activeElement)), inFault: Boolean(document.getElementById("fault")?.contains(document.activeElement)) })');
  };

  const titleErrorsBefore = pageErrors.length;
  try {
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await cdp.send('Page.navigate', { url: `${baseUrl}/?nosw=1&autoquality=0&nomsaa=1&renderscale=0.5` });

    let titleReady = false;
    const waitTitleStart = Date.now();
    while (Date.now() - waitTitleStart < 60000) {
      titleReady = await ev(`(() => {
        const title = document.getElementById('titleScreen');
        const loading = document.getElementById('loading');
        return Boolean(title && !title.hidden && (!loading || loading.classList.contains('done')));
      })()`).catch(() => false);
      if (titleReady) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check('Title-first (non-debug): title screen reaches interactive state without debug=1', titleReady);

    if (titleReady) {
      const bootState = await ev(`({
        hasDebugHandle: typeof window.__lilac !== 'undefined',
        faultHidden: Boolean(document.getElementById('fault')?.hidden),
      })`);
      check('Title-first (non-debug): window.__lilac is absent (deferred path active)', !bootState.hasDebugHandle && bootState.faultHidden);
      check(
        'Title-first (non-debug): expeditionModules.js and outside.js are not fetched on title',
        !requestedPaths.some((p) => p.endsWith('/src/expeditionModules.js') || p.endsWith('/src/outside.js')),
        `fetched=${requestedPaths.filter((p) => p.includes('expeditionModules') || p.includes('outside')).join(',') || 'none'}`,
      );

      // 1. Cross-tab storage event while stage === 'running' and expeditionReady === false.
      const storageRes = await ev(`(() => {
        localStorage.removeItem('solistation-codex-v1');
        localStorage.removeItem('solistation-save-v1');
        const payload = JSON.stringify({
          v: 1,
          expedition: 'e2e-cross-tab',
          zones: ['bay', 'hallway'],
          crystals: [],
          logs: [],
          milestones: ['bay'],
          roosts: [],
        });
        localStorage.setItem('solistation-codex-v1', payload);
        window.dispatchEvent(new StorageEvent('storage', { key: 'solistation-codex-v1', newValue: payload }));
        const continueVisible = !document.getElementById('titleContinue')?.hidden;
        localStorage.removeItem('solistation-codex-v1');
        window.dispatchEvent(new StorageEvent('storage', { key: 'solistation-codex-v1', newValue: null }));
        const continueHiddenAfterErase = Boolean(document.getElementById('titleContinue')?.hidden);
        return { continueVisible, continueHiddenAfterErase };
      })()`);
      check(
        'Title-first (non-debug): cross-tab storage event updates title without throwing on null pip/ui',
        storageRes.continueVisible && storageRes.continueHiddenAfterErase && pageErrors.length === titleErrorsBefore,
        `continueVisible=${storageRes.continueVisible}, hiddenAfterErase=${storageRes.continueHiddenAfterErase}, errors=${pageErrors.length - titleErrorsBefore}`,
      );

      // 2. WebGL context loss + restoration with ui === null clears #fault and releases focus trap.
      const lostRes = await ev(`(() => {
        const canvas = document.getElementById('scene');
        const evLost = new Event('webglcontextlost', { cancelable: true });
        canvas.dispatchEvent(evLost);
        return {
          defaultPrevented: evLost.defaultPrevented,
          faultShown: !document.getElementById('fault')?.hidden,
          faultTitle: document.getElementById('faultTitle')?.textContent || '',
          activeId: document.activeElement?.id || '',
        };
      })()`);
      check(
        'Title-first (non-debug): webglcontextlost shows boot fault overlay and traps focus',
        lostRes.defaultPrevented && lostRes.faultShown && /graphics device/i.test(lostRes.faultTitle) && lostRes.activeId === 'faultReload',
        JSON.stringify(lostRes),
      );

      const restoredRes = await ev(`(() => {
        const canvas = document.getElementById('scene');
        canvas.dispatchEvent(new Event('webglcontextrestored'));
        return {
          faultHidden: Boolean(document.getElementById('fault')?.hidden),
          titleShown: !document.getElementById('titleScreen')?.hidden,
          inTitle: Boolean(document.getElementById('titleScreen')?.contains(document.activeElement)),
          activeId: document.activeElement?.id || '',
        };
      })()`);
      const afterRestoreTab = await sendTab(false);
      check(
        'Title-first (non-debug): webglcontextrestored clears #fault and releases focus trap back to title',
        restoredRes.faultHidden && restoredRes.titleShown && afterRestoreTab.inTitle && !afterRestoreTab.inFault && pageErrors.length === titleErrorsBefore,
        `restored=${JSON.stringify(restoredRes)}, tab=${JSON.stringify(afterRestoreTab)}`,
      );

      // 3. Deferred expedition import failure -> visible recovery notice -> clean retry into gameplay.
      const expBlockBefore = blockedHits;
      activeBlockPattern = /\/src\/expeditionModules\.js(\?|$)/;
      await ev(`document.getElementById('titleNew')?.click()`);
      let failedStatus = null;
      const waitFailStart = Date.now();
      while (Date.now() - waitFailStart < 20000) {
        failedStatus = await ev(`(() => {
          const status = document.getElementById('titleStatus')?.textContent || '';
          const btn = document.getElementById('titleNew');
          if (/Could not load expedition/i.test(status) && btn && !btn.disabled) {
            return {
              status,
              titleShown: !document.getElementById('titleScreen')?.hidden,
              faultHidden: Boolean(document.getElementById('fault')?.hidden),
            };
          }
          return null;
        })()`);
        if (failedStatus) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const expeditionBlockHits = blockedHits - expBlockBefore;
      check(
        'Title-first (non-debug): deferred import failure shows visible recovery notice and re-enables launch',
        Boolean(failedStatus) && failedStatus.titleShown && failedStatus.faultHidden && expeditionBlockHits > 0,
        `hits=${expeditionBlockHits}, state=${JSON.stringify(failedStatus)}`,
      );

      // Expected console entry from the intentionally blocked expeditionModules.js fetch.
      pageErrors.splice(titleErrorsBefore);

      // Unblock and retry clicking #titleNew — must build expedition and dismiss title cleanly.
      activeBlockPattern = null;
      await ev(`document.getElementById('titleNew')?.click()`);
      let launched = false;
      const waitLaunchStart = Date.now();
      while (Date.now() - waitLaunchStart < 60000) {
        launched = await ev(`(() => {
          const title = document.getElementById('titleScreen');
          const fault = document.getElementById('fault');
          return Boolean(title?.hidden && fault?.hidden);
        })()`);
        if (launched) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      check(
        'Title-first (non-debug): retrying Begin expedition after import failure loads world and enters gameplay cleanly',
        launched && pageErrors.length === titleErrorsBefore,
        `launched=${launched}, errors=${pageErrors.length - titleErrorsBefore}`,
      );
    }

    // --- Delayed-load hash / back-forward launch arbitration regression (cold title) ---
    // 1. Hold expeditionModules.js on a cold title screen, click Begin, set location.hash='#/sky'.
    //    Verify #flight stays hidden while Begin is pending, then after releasing expeditionModules.js
    //    verify clean Sky Run handoff (flight visible, body.racing=true, titleScreen NOT hidden / expedition NOT running behind it).
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    const waitColdTitle = async (tag) => {
      await cdp.send('Page.navigate', { url: 'about:blank' });
      // Wait for the old document's pagehide handlers before clearing its save.
      const blankStart = Date.now();
      while (!(await ev('location.href === "about:blank"').catch(() => false))) {
        if (Date.now() - blankStart >= 15000) return false;
        await new Promise((r) => setTimeout(r, 50));
      }
      await cdp.send('Storage.clearDataForOrigin', { origin: baseUrl, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${baseUrl}/?nosw=1&autoquality=0&nomsaa=1&renderscale=0.5&routeTest=${tag}` });
      const tStart = Date.now();
      while (Date.now() - tStart < 60000) {
        const ready = await ev(`(() => {
          if (!location.search.includes(${JSON.stringify(`routeTest=${tag}`)})) return false;
          const title = document.getElementById('titleScreen');
          const loading = document.getElementById('loading');
          const begin = document.getElementById('titleNew');
          const resume = document.getElementById('titleContinue');
          return Boolean(title && !title.hidden && begin && !begin.disabled && resume?.hidden
            && (!loading || loading.classList.contains('done')));
        })()`).catch(() => false);
        if (ready) return true;
        await new Promise((r) => setTimeout(r, 150));
      }
      return false;
    };
    const releaseHeld = async () => {
      const ids = heldRequests.splice(0);
      for (const requestId of ids) {
        await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
      }
    };

    const routeErrorsBefore = pageErrors.length;
    holdPattern = null;
    heldRequests = [];
    const coldReady1 = await waitColdTitle('sky-handoff');
    if (coldReady1) {
      holdPattern = /\/src\/expeditionModules\.js(\?|$)/;
      await ev(`document.getElementById('titleNew')?.click()`);
      const waitHoldStart = Date.now();
      while (Date.now() - waitHoldStart < 15000 && heldRequests.length === 0) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const heldHit = heldRequests.length > 0;
      const whileHeld = await ev(`(async () => {
        location.hash = '#/sky';
        await new Promise((r) => setTimeout(r, 200));
        return {
          titleRunDisabled: Boolean(document.getElementById('titleRun')?.disabled),
          titleRunBusy: document.getElementById('titleRun')?.getAttribute('aria-busy'),
          flightHidden: Boolean(document.getElementById('flight')?.hidden),
          racing: document.body.classList.contains('racing'),
          titleHidden: Boolean(document.getElementById('titleScreen')?.hidden),
          hash: location.hash,
        };
      })()`);
      check(
        'Delayed-load route arbitration: #/sky hashchange does not open flight overlay while Begin is pending',
        heldHit && whileHeld.titleRunDisabled && whileHeld.titleRunBusy === 'true'
          && whileHeld.flightHidden && !whileHeld.racing && !whileHeld.titleHidden && whileHeld.hash === '#/sky',
        `held=${heldHit}, state=${JSON.stringify(whileHeld)}`,
      );

      holdPattern = null;
      await releaseHeld();
      let settledSky = null;
      const waitSkyStart = Date.now();
      while (Date.now() - waitSkyStart < 30000) {
        settledSky = await ev(`(() => {
          const flight = document.getElementById('flight');
          const title = document.getElementById('titleScreen');
          const runBtn = document.getElementById('titleRun');
          if (flight && !flight.hidden && document.body.classList.contains('racing') && runBtn && !runBtn.disabled) {
            return {
              flightHidden: flight.hidden,
              racing: document.body.classList.contains('racing'),
              titleHidden: Boolean(title?.hidden),
              hash: location.hash,
            };
          }
          return null;
        })()`);
        if (settledSky) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      // Give an extra beat to confirm expedition does not subsequently hide #titleScreen behind #flight.
      await new Promise((r) => setTimeout(r, 250));
      const postBeat = await ev(`({
        flightHidden: Boolean(document.getElementById('flight')?.hidden),
        racing: document.body.classList.contains('racing'),
        titleHidden: Boolean(document.getElementById('titleScreen')?.hidden),
        hash: location.hash,
      })`);
      check(
        'Delayed-load route arbitration: releasing expedition hands off cleanly to #/sky without running expedition behind flight overlay',
        Boolean(settledSky) && !postBeat.flightHidden && postBeat.racing && !postBeat.titleHidden
          && postBeat.hash === '#/sky' && pageErrors.length === routeErrorsBefore,
        `postBeat=${JSON.stringify(postBeat)}, errors=${pageErrors.length - routeErrorsBefore}`,
      );
    } else {
      check('Delayed-load route arbitration: cold title screen reached ready state', false);
    }

    // 2. Hold expeditionModules.js, click Begin, navigate to #/sky then Back (''), release -> expedition enters cleanly with no flight overlay.
    holdPattern = null;
    heldRequests = [];
    const coldReady2 = await waitColdTitle('back-coalesce');
    if (coldReady2) {
      holdPattern = /\/src\/expeditionModules\.js(\?|$)/;
      await ev(`document.getElementById('titleNew')?.click()`);
      const waitHold2 = Date.now();
      while (Date.now() - waitHold2 < 15000 && heldRequests.length === 0) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const heldHit2 = heldRequests.length > 0;
      await ev(`(async () => {
        location.hash = '#/sky';
        await new Promise((r) => setTimeout(r, 100));
        history.back();
        await new Promise((r) => setTimeout(r, 120));
      })()`);
      holdPattern = null;
      await releaseHeld();
      let enteredClean = null;
      const waitExpStart = Date.now();
      while (Date.now() - waitExpStart < 60000) {
        enteredClean = await ev(`(() => {
          const title = document.getElementById('titleScreen');
          if (title?.hidden) {
            return {
              titleHidden: true,
              flightHidden: Boolean(document.getElementById('flight')?.hidden),
              racing: document.body.classList.contains('racing'),
              hash: location.hash,
            };
          }
          return null;
        })()`);
        if (enteredClean) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      check(
        'Delayed-load route arbitration: #/sky then Back while Begin is pending coalesces to latest route and enters expedition cleanly',
        heldHit2 && Boolean(enteredClean) && enteredClean.titleHidden && enteredClean.flightHidden
          && !enteredClean.racing && pageErrors.length === routeErrorsBefore,
        `held=${heldHit2}, state=${JSON.stringify(enteredClean)}, errors=${pageErrors.length - routeErrorsBefore}`,
      );
    } else {
      check('Delayed-load route arbitration (back-forward): cold title screen reached ready state', false);
    }

    // 3. Hold vault.js during Begin (post-expeditionModules, cryo intro wait from #629), navigate to #/sky,
    //    verify flight waits until vault.js releases, then hands off cleanly to #/sky without starting stale cryo intro.
    holdPattern = null;
    heldRequests = [];
    const coldReady3 = await waitColdTitle('vault-sky-handoff');
    if (coldReady3) {
      holdPattern = /\/src\/vault\.js(\?|$)/;
      await ev(`(() => {
        // Begin prefetches the vault before the expedition is ready. Observe the
        // New Expedition reset so the hash changes at the actual vault await.
        const removeItem = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (key) {
          const result = removeItem.call(this, key);
          if (this === localStorage && key === 'solistation-save-v1') {
            window.__vaultLaunchReset = true;
            Storage.prototype.removeItem = removeItem;
          }
          return result;
        };
        document.getElementById('titleNew')?.click();
      })()`);
      const waitHold3 = Date.now();
      let resetReached = false;
      while (Date.now() - waitHold3 < 30000) {
        resetReached = await ev('window.__vaultLaunchReset === true');
        if (resetReached && heldRequests.length > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      const heldHit3 = heldRequests.length > 0;
      const whileVaultHeld = await ev(`(async () => {
        window.__vaultTitleHid = false;
        const titleEl = document.getElementById('titleScreen');
        window.__vaultTitleObserver?.disconnect?.();
        if (titleEl) {
          window.__vaultTitleObserver = new MutationObserver(() => {
            if (titleEl.hidden) window.__vaultTitleHid = true;
          });
          window.__vaultTitleObserver.observe(titleEl, { attributes: true, attributeFilter: ['hidden'] });
        }
        location.hash = '#/sky';
        await new Promise((r) => setTimeout(r, 200));
        return {
          titleRunDisabled: Boolean(document.getElementById('titleRun')?.disabled),
          flightHidden: Boolean(document.getElementById('flight')?.hidden),
          racing: document.body.classList.contains('racing'),
          cinema: document.body.classList.contains('cinema'),
          wakeHidden: Boolean(document.getElementById('wake')?.hidden),
          titleHidden: Boolean(document.getElementById('titleScreen')?.hidden),
          hash: location.hash,
        };
      })()`);
      check(
        'Delayed-vault route arbitration: #/sky waits while cryo vault is loading on Begin',
        heldHit3 && resetReached && whileVaultHeld.titleRunDisabled && whileVaultHeld.flightHidden
          && !whileVaultHeld.racing && !whileVaultHeld.cinema && whileVaultHeld.wakeHidden
          && !whileVaultHeld.titleHidden && whileVaultHeld.hash === '#/sky',
        `held=${heldHit3}, reset=${resetReached}, state=${JSON.stringify(whileVaultHeld)}`,
      );

      holdPattern = null;
      await releaseHeld();
      let settledVaultSky = null;
      const waitVaultSkyStart = Date.now();
      while (Date.now() - waitVaultSkyStart < 30000) {
        settledVaultSky = await ev(`(() => {
          const flight = document.getElementById('flight');
          const runBtn = document.getElementById('titleRun');
          if (flight && !flight.hidden && document.body.classList.contains('racing') && runBtn && !runBtn.disabled) {
            return true;
          }
          return null;
        })()`);
        if (settledVaultSky) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      await new Promise((r) => setTimeout(r, 250));
      const postVaultBeat = await ev(`(() => {
        window.__vaultTitleObserver?.disconnect?.();
        return {
          flightHidden: Boolean(document.getElementById('flight')?.hidden),
          racing: document.body.classList.contains('racing'),
          cinema: document.body.classList.contains('cinema'),
          wakeHidden: Boolean(document.getElementById('wake')?.hidden),
          titleHidden: Boolean(document.getElementById('titleScreen')?.hidden),
          titleHidDuringRelease: Boolean(window.__vaultTitleHid),
          hash: location.hash,
        };
      })()`);
      check(
        'Delayed-vault route arbitration: releasing vault hands off cleanly to #/sky without starting stale cryo intro',
        Boolean(settledVaultSky) && !postVaultBeat.flightHidden && postVaultBeat.racing
          && !postVaultBeat.cinema && postVaultBeat.wakeHidden && !postVaultBeat.titleHidden
          && !postVaultBeat.titleHidDuringRelease
          && postVaultBeat.hash === '#/sky' && pageErrors.length === routeErrorsBefore,
        `postVaultBeat=${JSON.stringify(postVaultBeat)}, errors=${pageErrors.length - routeErrorsBefore}`,
      );
    } else {
      check('Delayed-vault route arbitration: cold title screen reached ready state', false);
    }
  } finally {
    holdPattern = null;
    for (const requestId of heldRequests.splice(0)) {
      await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
    }
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
    await cdp.send('Fetch.disable').catch(() => {});
  }

  return { checks, elapsedMs: Date.now() - t0 };
}
