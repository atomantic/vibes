// Startup fault card browser check, run by test/speedrun.mjs inside its headless Chrome.
// One startup module (src/fauna.js) is blocked at the network layer, so src/main.js never
// runs and only the inline startup guard in index.html can show the error card.
const BLOCKED = /\/src\/fauna\.js(\?|$)/;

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

  cdp.on('Fetch.requestPaused', (params) => {
    if (BLOCKED.test(params.request.url)) {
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
      check('Startup fault: #faultDetail is populated with diagnostics', shown.detail.trim().length > 0, shown.detail);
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
  return { checks, elapsedMs: Date.now() - t0 };
}
