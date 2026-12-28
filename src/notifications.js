// Central game-clock HUD notification coordinator with priority lanes.
// All transient HUD timers advance only when `update(dt)` receives a positive
// `live` delta (dt = 0 whenever `controls.frozen` is true), so active notices
// freeze cleanly behind pause/codex/settings modals and resume on unpause.
//
// Priority lanes:
// - Photo Mode suppresses new non-photo popups across all transient surfaces.
// - #chapterCard suppresses #zoneBanner while active.
// - #caption takes precedence over #toast inside #feed (mutual exclusion);
//   incoming toasts queue until #caption finishes, and an active toast yields
//   back to the front of the queue if a caption starts.

export const ZONE_HOLD_SEC = 2.2;
export const ZONE_FADE_SEC = 0.42;
export const TOAST_HOLD_SINGLE_SEC = 3.4;
const TOAST_HOLD_QUEUED_SEC = 2.2;
export const TOAST_FADE_SEC = 0.28;
export const STYLE_POP_SEC = 2.15;
export const FLASH_SEC = 4.0;
export const HINT_FADE_WALK_SEC = 7.0;
export const HINT_FADE_OTHER_SEC = 14.0;
export const PHOTO_STATUS_SEC = 3.2;
const TOAST_QUEUE_MAX = 4;

export class HudNotificationCoordinator {
  constructor({
    zoneTag = null,
    zoneBanner = null,
    zoneBannerTitle = null,
    zoneBannerSub = null,
    toast = null,
    toastKicker = null,
    toastBody = null,
    styleFeed = null,
    hint = null,
    statusEl = null,
    photoStatus = null,
    words = (t) => t,
    isPhotoMode = () => false,
    onHintExpire = null,
    comms = null,
  } = {}) {
    this.zoneTag = zoneTag;
    this.zoneBanner = zoneBanner;
    this.zoneBannerTitle = zoneBannerTitle;
    this.zoneBannerSub = zoneBannerSub;
    this.toast = toast;
    this.toastKicker = toastKicker;
    this.toastBody = toastBody;
    this.styleFeed = styleFeed;
    this.hint = hint;
    this.statusEl = statusEl;
    this.photoStatus = photoStatus;
    this.words = words;
    this.isPhotoMode = isPhotoMode;
    this.onHintExpire = onHintExpire;
    this.comms = comms;

    this.toastQueue = [];
    this._activeToast = null;
    this._toastPhase = 'idle'; // 'idle' | 'show' | 'fade'
    this._toastTimer = 0;

    this._zonePhase = 'idle'; // 'idle' | 'show' | 'fade'
    this._zoneTimer = 0;

    this._styleItems = [];
    this._stylePaused = false;

    this._flashTimer = 0;
    this._hintTimer = 0;
    this._hintPendingText = null;
    this._onHintRead = null;
    this._photoStatusTimer = 0;
  }

  attachComms(comms) {
    this.comms = comms;
  }

  isChapterCardActive() {
    if (!this.comms) return false;
    return Boolean(this.comms.carding || (this.comms.card && !this.comms.card.hidden));
  }

  isCaptionBusy() {
    if (!this.comms) return false;
    return Boolean(this.comms.captionActive || this.comms.captionPending);
  }

  // Called when Comms state changes (caption starts/ends or chapter card starts)
  // so priority lanes react immediately without waiting for the next frame.
  syncCommsState() {
    if (this.isChapterCardActive()) {
      this._hideZoneBannerImmediately();
    }
    if (this.isCaptionBusy()) {
      this._yieldActiveToast();
    } else if (this._toastPhase === 'idle' && this.toastQueue.length > 0 && !this.isPhotoMode()) {
      this._pumpToast();
    }
  }

  _hideZoneBannerImmediately() {
    this._zonePhase = 'idle';
    this._zoneTimer = 0;
    if (this.zoneBanner) {
      this.zoneBanner.classList.remove('show');
      this.zoneBanner.hidden = true;
    }
  }

  _yieldActiveToast() {
    if (this._toastPhase === 'idle') return;
    if (this._toastPhase === 'show' && this._activeToast) {
      const exists = this.toastQueue.some(
        (t) => t.kicker === this._activeToast.kicker && t.body === this._activeToast.body,
      );
      if (!exists) {
        this.toastQueue.unshift(this._activeToast);
        if (this.toastQueue.length > TOAST_QUEUE_MAX) this.toastQueue.length = TOAST_QUEUE_MAX;
      }
    }
    this._activeToast = null;
    this._toastPhase = 'idle';
    this._toastTimer = 0;
    if (this.toast) {
      this.toast.classList.remove('show', 'tone-amber', 'tone-cyan');
      this.toast.hidden = true;
    }
  }

  setZoneBanner(title, sub = '') {
    if (this.zoneTag && title) {
      this.zoneTag.textContent = title;
      this.zoneTag.classList.remove('fresh');
      void this.zoneTag.offsetWidth;
      this.zoneTag.classList.add('fresh');
    }
    if (!this.zoneBanner || !title) return false;
    if (this.isPhotoMode() || this.isChapterCardActive()) return false;
    if (this.zoneBannerTitle) this.zoneBannerTitle.textContent = title;
    if (this.zoneBannerSub) this.zoneBannerSub.textContent = this.words(sub || '');
    this.zoneBanner.hidden = false;
    void this.zoneBanner.offsetWidth;
    this.zoneBanner.classList.add('show');
    this._zonePhase = 'show';
    this._zoneTimer = ZONE_HOLD_SEC;
    return true;
  }

  clearToasts() {
    this.toastQueue.length = 0;
    this._activeToast = null;
    this._toastPhase = 'idle';
    this._toastTimer = 0;
    if (this.toast) {
      this.toast.classList.remove('show', 'tone-amber', 'tone-cyan');
      this.toast.hidden = true;
    }
  }

  dismissToast() {
    if (this._toastPhase === 'idle' && !this._activeToast) return false;
    this._activeToast = null;
    this._toastPhase = 'idle';
    this._toastTimer = 0;
    if (this.toast) {
      this.toast.classList.remove('show', 'tone-amber', 'tone-cyan');
      this.toast.hidden = true;
    }
    if (this.toastQueue.length > 0 && !this.isCaptionBusy() && !this.isPhotoMode()) {
      this._pumpToast();
    }
    return true;
  }

  showToast(kicker, body, tone = 'default') {
    if (!this.toast) return false;
    if (this.isPhotoMode()) return false;
    const normKicker = String(kicker ?? '');
    const normBody = String(this.words(body ?? ''));
    // Deduplicate identical (kicker, body) against both the active toast and queued items.
    if (
      this._toastPhase === 'show'
      && this._activeToast
      && this._activeToast.kicker === normKicker
      && this._activeToast.body === normBody
    ) {
      return false;
    }
    if (this.toastQueue.some((t) => t.kicker === normKicker && t.body === normBody)) {
      return false;
    }
    const entry = { kicker: normKicker, body: normBody, tone };
    if (this.toastQueue.length < TOAST_QUEUE_MAX) {
      this.toastQueue.push(entry);
    } else {
      this.toastQueue[this.toastQueue.length - 1] = entry;
    }
    if (this._toastPhase === 'idle' && !this.isCaptionBusy()) {
      this._pumpToast();
    }
    return true;
  }

  _pumpToast() {
    if (!this.toast || this.isCaptionBusy() || this.isPhotoMode()) {
      this._activeToast = null;
      this._toastPhase = 'idle';
      this._toastTimer = 0;
      return;
    }
    if (!this.toastQueue.length) {
      this._activeToast = null;
      this._toastPhase = 'idle';
      this._toastTimer = 0;
      return;
    }
    const next = this.toastQueue.shift();
    this._activeToast = next;
    this._toastPhase = 'show';
    this._toastTimer = this.toastQueue.length ? TOAST_HOLD_QUEUED_SEC : TOAST_HOLD_SINGLE_SEC;
    if (this.toastKicker) this.toastKicker.textContent = next.kicker;
    if (this.toastBody) this.toastBody.textContent = next.body;
    this.toast.classList.remove('tone-amber', 'tone-cyan');
    if (next.tone === 'amber') this.toast.classList.add('tone-amber');
    else if (next.tone === 'cyan') this.toast.classList.add('tone-cyan');
    this.toast.hidden = false;
    void this.toast.offsetWidth;
    this.toast.classList.add('show');
  }

  showStyle(title, bonus = '', tone = 'cyan') {
    if (!this.styleFeed || this.isPhotoMode()) return false;
    const el = document.createElement('div');
    el.className = `style-pop${tone === 'amber' ? ' amber' : tone === 'crimson' ? ' crimson' : ''}`;
    el.innerHTML = `<span>${title}</span>${bonus ? `<small>${bonus}</small>` : ''}`;
    this.styleFeed.appendChild(el);
    this._styleItems.push({ el, ttl: STYLE_POP_SEC });
    while (this._styleItems.length > 3) {
      const oldest = this._styleItems.shift();
      oldest?.el?.remove?.();
    }
    while (this.styleFeed.children.length > 3) {
      this.styleFeed.firstElementChild?.remove?.();
    }
    return true;
  }

  scheduleHintFade(text, durationSec, onRead) {
    this._hintTimer = Math.max(0, durationSec);
    this._hintPendingText = text;
    this._onHintRead = onRead;
  }

  cancelHintFade() {
    this._hintTimer = 0;
    this._hintPendingText = null;
    this._onHintRead = null;
  }

  flash(text, setHintFn) {
    if (this.isPhotoMode()) return false;
    const worded = this.words(text);
    setHintFn?.(worded, { passing: true });
    if (this.statusEl) this.statusEl.textContent = worded;
    this._flashTimer = FLASH_SEC;
    return true;
  }

  // Photo-specific capture feedback rendered inside the existing #photoCapture
  // strip so the canvas stays clean while Photo Mode still reports success and
  // failure via aria-live.
  showPhotoStatus(message, { error = false } = {}) {
    if (!this.photoStatus) return false;
    const text = String(message ?? '').trim();
    if (!text) {
      this.clearPhotoStatus();
      return false;
    }
    this.photoStatus.textContent = text;
    this.photoStatus.classList.toggle('is-error', Boolean(error));
    if (this.photoStatus.dataset) this.photoStatus.dataset.status = error ? 'error' : 'ok';
    this.photoStatus.hidden = false;
    this._photoStatusTimer = PHOTO_STATUS_SEC;
    return true;
  }

  clearPhotoStatus() {
    this._photoStatusTimer = 0;
    if (!this.photoStatus) return;
    this.photoStatus.hidden = true;
    this.photoStatus.textContent = '';
    this.photoStatus.classList.remove('is-error');
    if (this.photoStatus.dataset) delete this.photoStatus.dataset.status;
  }

  update(dt) {
    const paused = !(dt > 0);
    if (this.styleFeed && this._stylePaused !== paused) {
      this.styleFeed.classList.toggle('paused', paused);
      this._stylePaused = paused;
    }

    // Priority lane enforcement runs even on zero-dt frames so chapter cards
    // or captions preempt immediately.
    if (this.isChapterCardActive() && this._zonePhase !== 'idle') {
      this._hideZoneBannerImmediately();
    }
    if (this.isCaptionBusy()) {
      this._yieldActiveToast();
    } else if (this._toastPhase === 'idle' && this.toastQueue.length > 0 && !this.isPhotoMode()) {
      this._pumpToast();
    }

    if (paused) return;

    // 1. Zone banner timer
    if (this._zonePhase === 'show') {
      this._zoneTimer -= dt;
      if (this._zoneTimer <= 0) {
        this.zoneBanner?.classList.remove('show');
        this._zonePhase = 'fade';
        this._zoneTimer = ZONE_FADE_SEC;
      }
    } else if (this._zonePhase === 'fade') {
      this._zoneTimer -= dt;
      if (this._zoneTimer <= 0) {
        if (this.zoneBanner && !this.zoneBanner.classList.contains('show')) {
          this.zoneBanner.hidden = true;
        }
        this._zonePhase = 'idle';
        this._zoneTimer = 0;
      }
    }

    // 2. Toast timer
    if (this._toastPhase === 'show') {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0) {
        this.toast?.classList.remove('show');
        this._toastPhase = 'fade';
        this._toastTimer = TOAST_FADE_SEC;
      }
    } else if (this._toastPhase === 'fade') {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0) {
        if (this.toast && !this.toast.classList.contains('show')) {
          this.toast.hidden = true;
        }
        this._activeToast = null;
        this._toastPhase = 'idle';
        this._toastTimer = 0;
        if (this.toastQueue.length > 0 && !this.isCaptionBusy() && !this.isPhotoMode()) {
          this._pumpToast();
        }
      }
    }

    // 3. Style pop timers
    if (this._styleItems.length > 0) {
      let write = 0;
      for (let i = 0; i < this._styleItems.length; i++) {
        const item = this._styleItems[i];
        item.ttl -= dt;
        if (item.ttl <= 0) {
          item.el?.remove?.();
        } else {
          this._styleItems[write++] = item;
        }
      }
      this._styleItems.length = write;
    }

    // 4. Flash hint timer
    if (this._flashTimer > 0) {
      this._flashTimer -= dt;
      if (this._flashTimer <= 0) {
        this._flashTimer = 0;
        this.onHintExpire?.();
      }
    }

    // 5. Touch hint read-fade timer
    if (this._hintTimer > 0) {
      this._hintTimer -= dt;
      if (this._hintTimer <= 0) {
        const text = this._hintPendingText;
        const cb = this._onHintRead;
        this._hintTimer = 0;
        this._hintPendingText = null;
        this._onHintRead = null;
        cb?.(text);
      }
    }

    // 6. Photo capture strip status timer
    if (this._photoStatusTimer > 0) {
      this._photoStatusTimer -= dt;
      if (this._photoStatusTimer <= 0) {
        this.clearPhotoStatus();
      }
    }
  }
}

// Executes a photo capture and download while keeping photoCount accurate
// (incremented only when capture succeeds and, if requested, download succeeds)
// and routing feedback to the Photo Mode capture strip when photoMode is active
// or to a toast otherwise.
export function performPhotoCapture({
  ready = true,
  render,
  toDataURL,
  download = true,
  downloadUrl,
  onSuccess,
  ui = null,
} = {}) {
  const reportFailure = (stripMsg, toastBody) => {
    if (ui?.photoMode) {
      ui.showPhotoStatus?.(stripMsg, { error: true });
    } else {
      ui?.showToast?.('PHOTO FAILED', toastBody, 'amber');
    }
  };

  if (!ready) {
    reportFailure('CAPTURE FAILED', 'Photo capture is unavailable right now');
    return null;
  }

  try {
    render?.();
  } catch (err) {
    console.warn('Photo capture render failed', err);
    reportFailure('CAPTURE FAILED', 'Could not capture the current frame');
    return null;
  }

  let url;
  try {
    url = toDataURL?.();
  } catch (err) {
    console.warn('Photo capture failed', err);
    reportFailure('CAPTURE FAILED', 'Could not capture the current frame');
    return null;
  }

  if (typeof url !== 'string' || !url.startsWith('data:image/png')) {
    reportFailure('CAPTURE FAILED', 'Could not encode the current frame');
    return null;
  }

  let saved = false;
  if (download) {
    try {
      const ok = downloadUrl?.(url);
      saved = ok !== false;
    } catch {
      saved = false;
    }
    if (!saved) {
      reportFailure('DOWNLOAD FAILED', 'Download unavailable in this context');
      return url;
    }
  }

  onSuccess?.();
  if (ui?.photoMode) {
    ui.showPhotoStatus?.(saved ? 'SAVED' : 'CAPTURED', { error: false });
  } else {
    ui?.showToast?.(
      'PHOTO SAVED',
      saved ? 'Saved to your downloads folder' : 'Captured — download unavailable in this context',
      'cyan',
    );
  }
  return url;
}
