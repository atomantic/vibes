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
  let requestedPaths = null;

  cdp.on('Fetch.requestPaused', (params) => {
    const url = params.request.url;
    if (requestedPaths) {
      try { requestedPaths.push(new URL(url).pathname); } catch { /* ignore */ }
    }
    if (activeBlockPattern && activeBlockPattern.test(url)) {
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
  } finally {
    await cdp.send('Fetch.disable').catch(() => {});
  }

  return { checks, elapsedMs: Date.now() - t0 };
}
