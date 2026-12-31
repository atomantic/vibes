// Pure-Node unit tests for HudNotificationCoordinator, Comms dismiss/mutual-exclusion,
// toast deduplication, game-clock timer freezing, chapter-card suppression, and Photo Mode.
import assert from 'node:assert/strict';
import { MockElement } from './helpers.mjs';

class NotificationElement extends MockElement {
  constructor(tag = 'div', id = '') {
    super(tag, id, { hidden: true });
    this._kids = {};
  }
  querySelector(sel) {
    if (sel === '.hud-dismiss') return this._kids[sel] ??= new NotificationElement('button');
    return this._kids[sel] ??= new NotificationElement();
  }
}

function makeHarness() {
  const els = {
    caption: new NotificationElement('div', 'caption'),
    captionLive: new NotificationElement('div', 'captionLive'),
    chapterCard: new NotificationElement('div', 'chapterCard'),
    zoneTag: new NotificationElement('span', 'zoneTag'),
    zoneBanner: new NotificationElement('div', 'zoneBanner'),
    zoneBannerTitle: new NotificationElement('div', 'zoneBannerTitle'),
    zoneBannerSub: new NotificationElement('div', 'zoneBannerSub'),
    toast: new NotificationElement('div', 'toast'),
    toastKicker: new NotificationElement('div', 'toastKicker'),
    toastBody: new NotificationElement('div', 'toastBody'),
    styleFeed: new NotificationElement('div', 'styleFeed'),
    hint: new NotificationElement('div', 'hint'),
    status: new NotificationElement('div', 'status'),
    photoStatus: new NotificationElement('span', 'photoStatus'),
  };
  els.chapterCard.children = [new NotificationElement('div'), new NotificationElement('h2'), new NotificationElement('p')];
  els.styleFeed.hidden = false;
  els.hint.hidden = false;

  globalThis.document = {
    getElementById: (id) => els[id] ?? null,
    createElement: (tag) => new NotificationElement(tag),
  };

  let photoMode = false;
  let hintExpired = 0;
  let coordinator;

  const comms = new Comms({
    instant: true,
    onCaptionChange: () => coordinator?.syncCommsState(),
  });

  coordinator = new HudNotificationCoordinator({
    zoneTag: els.zoneTag,
    zoneBanner: els.zoneBanner,
    zoneBannerTitle: els.zoneBannerTitle,
    zoneBannerSub: els.zoneBannerSub,
    toast: els.toast,
    toastKicker: els.toastKicker,
    toastBody: els.toastBody,
    styleFeed: els.styleFeed,
    hint: els.hint,
    statusEl: els.status,
    photoStatus: els.photoStatus,
    isPhotoMode: () => photoMode,
    onHintExpire: () => { hintExpired++; },
    comms,
  });

  const tick = (sec, step = 0.05) => {
    for (let t = 0; t < sec; t += step) {
      comms.update(step);
      coordinator.update(step);
    }
  };
  const tickFrozen = (frames = 40) => {
    for (let i = 0; i < frames; i++) {
      comms.update(0);
      coordinator.update(0);
    }
  };

  return {
    els,
    comms,
    coordinator,
    tick,
    tickFrozen,
    setPhotoMode: (v) => { photoMode = v; },
    getHintExpired: () => hintExpired,
  };
}

const { Comms } = await import('../src/comms.js');
const {
  HudNotificationCoordinator,
  performPhotoCapture,
  ZONE_HOLD_SEC,
  ZONE_FADE_SEC,
  TOAST_HOLD_SINGLE_SEC,
  TOAST_FADE_SEC,
  STYLE_POP_SEC,
  PHOTO_STATUS_SEC,
} = await import('../src/notifications.js');

// 1. Game-clock timers freeze while controls.frozen (dt = 0) and resume on unpause
{
  const { els, coordinator, tick, tickFrozen, getHintExpired } = makeHarness();
  let hintReadText = null;
  coordinator.showToast('DISCOVERY', 'Biometric crystal logged', 'cyan');
  coordinator.setZoneBanner('SERATH PLAINS', 'Open basin');
  coordinator.showStyle('SLIDE JUMP', '+MOMENTUM', 'cyan');
  coordinator.flash('Airlock cycling', (txt) => { els.hint.textContent = txt; });
  coordinator.scheduleHintFade('Touch hint', 7.0, (txt) => { hintReadText = txt; });

  assert.equal(els.toast.hidden, false, 'toast is visible');
  assert.equal(els.zoneBanner.hidden, false, 'zone banner is visible');
  assert.equal(els.styleFeed.children.length, 1, 'style pop is mounted');

  // Freeze for many frames (simulating open modal / controls.frozen = true)
  tickFrozen(120);
  assert.equal(els.toast.hidden, false, 'toast does not expire while frozen');
  assert.ok(els.toast.classList.contains('show'), 'toast stays shown while frozen');
  assert.equal(els.zoneBanner.hidden, false, 'zone banner does not expire while frozen');
  assert.ok(els.zoneBanner.classList.contains('show'), 'zone banner stays shown while frozen');
  assert.equal(els.styleFeed.children.length, 1, 'style pop does not expire while frozen');
  assert.ok(els.styleFeed.classList.contains('paused'), 'style feed pauses CSS animation while frozen');
  assert.equal(getHintExpired(), 0, 'flash hint does not expire while frozen');
  assert.equal(hintReadText, null, 'touch hint fade does not expire while frozen');

  // Unpause and advance game clock past each timer
  tick(STYLE_POP_SEC + 0.1);
  assert.ok(!els.styleFeed.classList.contains('paused'), 'style feed resumes animation on unpause');
  assert.equal(els.styleFeed.children.length, 0, 'style pop expires on game clock');

  tick(ZONE_HOLD_SEC + ZONE_FADE_SEC);
  assert.equal(els.zoneBanner.hidden, true, 'zone banner hides after hold + fade');

  tick(TOAST_HOLD_SINGLE_SEC + TOAST_FADE_SEC);
  assert.equal(els.toast.hidden, true, 'toast hides after hold + fade');
  assert.equal(getHintExpired(), 1, 'flash hint expires on game clock');

  tick(3.0);
  assert.equal(hintReadText, 'Touch hint', 'touch hint fade expires on game clock');
}

// 2. Toast deduplication against both active toast and queued items
{
  const { els, coordinator, comms } = makeHarness();
  // Active toast dedup
  assert.equal(coordinator.showToast('SCAN', 'Crystal A', 'cyan'), true);
  assert.equal(coordinator.showToast('SCAN', 'Crystal A', 'cyan'), false, 'duplicate of active toast ignored');
  assert.equal(coordinator.toastQueue.length, 0, 'active duplicate not queued');

  // Queued toast dedup
  assert.equal(coordinator.showToast('SCAN', 'Crystal B', 'cyan'), true);
  assert.equal(coordinator.showToast('SCAN', 'Crystal B', 'cyan'), false, 'duplicate of queued toast ignored');
  assert.equal(coordinator.toastQueue.length, 1, 'only one queued entry for Crystal B');

  // While caption is active, pushing identical toasts twice queues only one
  coordinator.clearToasts();
  comms.say('Incoming transmission.', { who: 'MOTH', kind: 'archive', front: true });
  assert.equal(coordinator.showToast('BEACON', 'Signal locked', 'amber'), true);
  assert.equal(coordinator.showToast('BEACON', 'Signal locked', 'amber'), false);
  assert.equal(coordinator.toastQueue.length, 1, 'identical queued toasts deduplicated while caption active');
  assert.equal(els.toast.hidden, true, 'toast stays hidden while caption is pending/active');
}

// 3. Mutual exclusion in #feed: #caption takes priority over #toast (both call orders)
{
  // Order A: comms.say first, then showToast (hearSignal / crew cabin log)
  const h1 = makeHarness();
  h1.comms.say('Crew log excerpt.', { who: 'KAI', kind: 'archive', front: true });
  h1.coordinator.showToast('LOG SAVED', 'Full archive saved in Codex');
  h1.tick(0.1);
  assert.equal(h1.els.caption.hidden, false, 'caption is visible');
  assert.equal(h1.els.toast.hidden, true, 'toast is deferred while caption is visible');

  // Advance until caption finishes and hides
  h1.tick(6.0);
  assert.equal(h1.els.caption.hidden, true, 'caption cleared');
  assert.equal(h1.els.toast.hidden, false, 'deferred toast appears after caption clears');
  assert.equal(h1.els.toastKicker.textContent, 'LOG SAVED');

  // Order B: showToast first, then comms.say (receiverCommand beacon reroute)
  const h2 = makeHarness();
  h2.coordinator.showToast('BEACON REROUTED', 'Afterglow perk active', 'amber');
  assert.equal(h2.els.toast.hidden, false, 'toast started before comms.say');
  h2.comms.say('Beacon online.', { who: 'MOTH · BEACON ONLINE', kind: 'archive', front: true });
  // Priority lane immediately yields toast back to front of queue
  assert.equal(h2.els.toast.hidden, true, 'toast yields immediately when caption starts');
  assert.equal(h2.coordinator.toastQueue.length, 1, 'yielded toast preserved in queue');
  h2.tick(0.1);
  assert.equal(h2.els.caption.hidden, false, 'caption displays without toast overlap');
  assert.equal(h2.els.toast.hidden, true, 'toast remains hidden during caption');
  h2.tick(5.0);
  assert.equal(h2.els.caption.hidden, true, 'caption finishes');
  assert.equal(h2.els.toast.hidden, false, 'yielded toast displays after caption finishes');
  assert.equal(h2.els.toastKicker.textContent, 'BEACON REROUTED');
}

// 3a. Reset releases the caption lane immediately, including while the game clock is frozen.
{
  const { els, comms, coordinator, tick } = makeHarness();
  comms.say('Old expedition line.', { who: 'PIP', front: true });
  tick(0.05);
  assert.equal(els.caption.hidden, false, 'active caption is mounted');
  assert.equal(comms.captionActive, true);

  comms.reset();
  assert.equal(els.caption.hidden, true, 'reset hides the caption immediately');
  assert.equal(comms.captionActive, false, 'reset releases caption priority immediately');
  assert.equal(coordinator.showToast('NEW EXPEDITION', 'Welcome aboard', 'cyan'), true);
  assert.equal(els.toast.hidden, false, 'toast displays without waiting for a comms update');
}

// 3b. A delayed same-topic replacement removes the interrupted caption while waiting.
{
  const { els, comms, tick } = makeHarness();
  comms.say('The old line is still typing.', { who: 'PIP', topic: 'locker' });
  tick(0.1);
  assert.equal(els.caption.classList.contains('show'), true, 'original caption is showing');

  comms.say('Replacement line.', { who: 'PIP', topic: 'locker', wait: 1.0 });
  assert.equal(els.caption.classList.contains('show'), false, 'interrupted caption clears during replacement wait');
  tick(0.5);
  assert.equal(els.caption.classList.contains('show'), false, 'old caption stays cleared before wait elapses');
  tick(0.6);
  assert.equal(comms.line?.text, 'Replacement line.', 'replacement starts after its wait');
  assert.equal(els.caption.classList.contains('show'), true, 'replacement caption displays cleanly');
}

// 4. #chapterCard suppresses #zoneBanner (both incoming and active)
{
  const { els, comms, coordinator, tick } = makeHarness();
  coordinator.setZoneBanner('CRYSTAL BASIN', 'South plains');
  assert.equal(els.zoneBanner.hidden, false, 'zone banner shows normally');

  comms.announce('CHAPTER 1', 'First Light', 'Step outside.');
  assert.equal(els.zoneBanner.hidden, true, 'active zone banner hidden when chapter card starts');

  const shown = coordinator.setZoneBanner('SOLI RIDGE', 'High ground');
  assert.equal(shown, false, 'incoming zone banner suppressed while chapter card is active');
  assert.equal(els.zoneBanner.hidden, true, 'zone banner stays hidden');
  assert.equal(els.zoneTag.textContent, 'SOLI RIDGE', 'topbar zoneTag still updates quietly');

  // After chapter card finishes, zone banners work again
  tick(6.0);
  assert.equal(els.chapterCard.hidden, true, 'chapter card finished');
  assert.equal(coordinator.setZoneBanner('SOLI RIDGE', 'High ground'), true);
  assert.equal(els.zoneBanner.hidden, false, 'zone banner resumes after chapter card');
}

// 5. Dismiss buttons on #toast and #caption clear immediately and advance queue
{
  const { els, comms, coordinator, tick } = makeHarness();
  coordinator.showToast('FIRST', 'First body', 'cyan');
  coordinator.showToast('SECOND', 'Second body', 'amber');
  assert.equal(els.toastKicker.textContent, 'FIRST');

  assert.equal(coordinator.dismissToast(), true);
  assert.equal(els.toast.hidden, false, 'second toast appears immediately after dismissing first');
  assert.equal(els.toastKicker.textContent, 'SECOND');

  assert.equal(coordinator.dismissToast(), true);
  assert.equal(els.toast.hidden, true, 'toast hides when queue is empty');

  // Caption dismiss advances to next caption line, then releases queued toast
  comms.say('Line one.', { who: 'PIP-1' });
  comms.say('Line two.', { who: 'PIP-1' });
  coordinator.showToast('AFTER COMMS', 'Queued behind captions', 'cyan');
  tick(0.1);
  assert.equal(comms.line.text, 'Line one.');
  assert.equal(els.toast.hidden, true);

  els.caption.querySelector('.hud-dismiss').click();
  assert.equal(comms.line.text, 'Line two.', 'dismissing caption advances to next queued line');
  assert.equal(els.toast.hidden, true, 'toast still waits while second caption line is active');

  els.caption.querySelector('.hud-dismiss').click();
  assert.equal(comms.line, null);
  assert.equal(els.caption.hidden, true, 'caption hidden immediately when last line dismissed');
  assert.equal(els.toast.hidden, false, 'queued toast pumps immediately once caption clears');
  assert.equal(els.toastKicker.textContent, 'AFTER COMMS');
}

// 6. Photo Mode suppresses non-photo popups while showing scoped photo capture
//    results (including download/capture failures) in the capture strip.
{
  const { els, coordinator, setPhotoMode, tick, tickFrozen } = makeHarness();
  setPhotoMode(true);
  assert.equal(coordinator.showToast('SUPPRESSED', 'Should not appear', 'cyan'), false);
  assert.equal(els.toast.hidden, true);
  assert.equal(coordinator.toastQueue.length, 0);

  assert.equal(coordinator.setZoneBanner('BASIN', 'Quiet'), false);
  assert.equal(els.zoneBanner.hidden, true);

  assert.equal(coordinator.showStyle('COMBO', '+100', 'amber'), false);
  assert.equal(els.styleFeed.children.length, 0);

  assert.equal(coordinator.flash('Ignored flash'), false);

  const mockUi = {
    get photoMode() { return true; },
    showPhotoStatus: (msg, opts) => coordinator.showPhotoStatus(msg, opts),
    showToast: (k, b, t) => coordinator.showToast(k, b, t),
  };

  let photoCount = 0;
  let shutterCount = 0;
  const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

  // 6a. Download failure in Photo Mode: does NOT increment photoCount, shows error in #photoStatus
  const failedDlUrl = performPhotoCapture({
    ready: true,
    render: () => {},
    toDataURL: () => fakePng,
    download: true,
    downloadUrl: () => { throw new Error('download blocked'); },
    onSuccess: () => { photoCount += 1; shutterCount += 1; },
    ui: mockUi,
  });
  assert.equal(failedDlUrl, fakePng, 'data URL still returned on download failure');
  assert.equal(photoCount, 0, 'photoCount does not increment when download fails');
  assert.equal(shutterCount, 0, 'shutter does not fire when download fails');
  assert.equal(els.photoStatus.hidden, false, 'photo capture strip shows failure status in Photo Mode');
  assert.equal(els.photoStatus.textContent, 'DOWNLOAD FAILED');
  assert.ok(els.photoStatus.classList.contains('is-error'), 'failure status has error styling');
  assert.equal(els.photoStatus.dataset.status, 'error');
  assert.equal(els.toast.hidden, true, 'canvas toast stays hidden in Photo Mode');

  // Non-photo popups remain suppressed while photo failure status is visible
  assert.equal(coordinator.showToast('DISCOVERY', 'Still suppressed', 'cyan'), false);
  assert.equal(coordinator.showStyle('COMBO', '+50', 'cyan'), false);
  assert.equal(els.toast.hidden, true);
  assert.equal(els.styleFeed.children.length, 0);

  // 6b. Render/encode failure in Photo Mode: returns null, does NOT increment photoCount, shows error
  const failedCap = performPhotoCapture({
    ready: true,
    render: () => {},
    toDataURL: () => { throw new Error('tainted canvas'); },
    download: true,
    downloadUrl: () => true,
    onSuccess: () => { photoCount += 1; shutterCount += 1; },
    ui: mockUi,
  });
  assert.equal(failedCap, null);
  assert.equal(photoCount, 0, 'photoCount does not increment on capture failure');
  assert.equal(els.photoStatus.hidden, false);
  assert.equal(els.photoStatus.textContent, 'CAPTURE FAILED');
  assert.ok(els.photoStatus.classList.contains('is-error'));

  // 6c. Successful download in Photo Mode: increments photoCount, shows ok status, expires on game clock
  const savedUrl = performPhotoCapture({
    ready: true,
    render: () => {},
    toDataURL: () => fakePng,
    download: true,
    downloadUrl: () => true,
    onSuccess: () => { photoCount += 1; shutterCount += 1; },
    ui: mockUi,
  });
  assert.equal(savedUrl, fakePng);
  assert.equal(photoCount, 1, 'photoCount increments only after download succeeds');
  assert.equal(shutterCount, 1);
  assert.equal(els.photoStatus.hidden, false);
  assert.equal(els.photoStatus.textContent, 'SAVED');
  assert.ok(!els.photoStatus.classList.contains('is-error'), 'success status clears error styling');
  assert.equal(els.photoStatus.dataset.status, 'ok');
  assert.equal(els.toast.hidden, true, 'canvas toast still hidden in Photo Mode');

  // Photo status freezes on dt = 0 and expires on game clock
  tickFrozen(60);
  assert.equal(els.photoStatus.hidden, false, 'photo status does not expire while frozen');
  tick(PHOTO_STATUS_SEC + 0.1);
  assert.equal(els.photoStatus.hidden, true, 'photo status clears after game-clock timer');

  // 6d. Outside Photo Mode: download failure shows amber toast without incrementing count;
  //     download: false increments count and fires shutter (speedrun contract)
  setPhotoMode(false);
  const outsideUi = {
    get photoMode() { return false; },
    showPhotoStatus: (msg, opts) => coordinator.showPhotoStatus(msg, opts),
    showToast: (k, b, t) => coordinator.showToast(k, b, t),
  };
  performPhotoCapture({
    ready: true,
    render: () => {},
    toDataURL: () => fakePng,
    download: true,
    downloadUrl: () => false,
    onSuccess: () => { photoCount += 1; shutterCount += 1; },
    ui: outsideUi,
  });
  assert.equal(photoCount, 1, 'outside Photo Mode, failed download also does not increment photoCount');
  assert.equal(els.toast.hidden, false);
  assert.equal(els.toastKicker.textContent, 'PHOTO FAILED');
  assert.ok(els.toast.classList.contains('tone-amber'));

  coordinator.clearToasts();
  performPhotoCapture({
    ready: true,
    render: () => {},
    toDataURL: () => fakePng,
    download: false,
    onSuccess: () => { photoCount += 1; shutterCount += 1; },
    ui: outsideUi,
  });
  assert.equal(photoCount, 2, 'download: false capture increments photoCount');
  assert.equal(shutterCount, 2, 'download: false capture fires shutter');
  assert.equal(els.toastKicker.textContent, 'PHOTO SAVED');
}

console.log('notifications: game-clock timers, priority lanes, dedup, dismiss, and Photo Mode pass');
