// Title screen and pause menu. Both are plain DOM overlays; the world keeps
// rendering behind them. While either is open the body carries `menu-open`,
// which the rest of the UI treats like an open modal.

import { FOCUSABLE, isVisible, trapFocus, releaseFocus, syncScrollFade } from './focusTrap.js';
import { isTouch } from './touchText.js';
import { storage, STORAGE_STATES } from './storage.js';

let controlsRegistryMod = null;
let controlsRegistryPromise = null;

function loadControlsRegistry() {
  if (controlsRegistryMod) return Promise.resolve(controlsRegistryMod);
  if (!controlsRegistryPromise) {
    controlsRegistryPromise = import('./controlsRegistry.js').then((mod) => {
      controlsRegistryMod = mod;
      controlsRegistryPromise = null;
      return mod;
    }).catch((err) => {
      controlsRegistryPromise = null;
      throw err;
    });
  }
  return controlsRegistryPromise;
}

const STORAGE_BADGES = {
  [STORAGE_STATES.OK]: 'LOCAL SAVE',
  [STORAGE_STATES.UNAVAILABLE]: 'SESSION ONLY',
  [STORAGE_STATES.QUOTA_EXCEEDED]: 'STORAGE FULL',
  [STORAGE_STATES.CORRUPT]: 'SAVE CORRUPT',
};

const STORAGE_NOTES = {
  [STORAGE_STATES.UNAVAILABLE]: 'Browser storage is blocked — progress lasts for this session only.',
  [STORAGE_STATES.QUOTA_EXCEEDED]: 'Browser storage is full — new progress cannot be saved to disk.',
};

const DEFAULT_LAUNCH_LABEL = 'Loading expedition…';

// The world's shortcuts sleep while a menu is open. Route the printed
// keys through the same buttons as touch, including their focus handoff.
const PAUSE_SHORTCUTS = {
  KeyU: 'pausePilot', KeyN: 'pauseMap', KeyB: 'pausePack', KeyK: 'pauseCodex',
  KeyI: 'pauseSettings', KeyH: 'pauseSynth', KeyP: 'pausePhoto', Slash: 'pauseHelp', F1: 'pauseHelp',
};

export class Menu {
  constructor(handlers) {
    this.handlers = handlers;
    const $ = (id) => document.getElementById(id);
    this.titleEl = $('titleScreen');
    this.pauseEl = $('pauseMenu');
    this.titleStatus = $('titleStatus');
    this.storageBadge = $('titleStorageBadge');
    this.storageNote = $('titleStorageNote');
    this.recoveryBanner = $('titleRecoveryBanner');
    this.recoveryCopyBtn = $('titleRecoveryCopy');
    this.recoveryDownloadBtn = $('titleRecoveryDownload');
    this.recoveryFileInput = $('titleRecoveryFile');
    this.recoveryPasteToggleBtn = $('titleRecoveryPasteToggle');
    this.recoveryPastePanel = $('titleRecoveryPastePanel');
    this.recoveryPasteInput = $('titleRecoveryPasteInput');
    this.recoveryStatus = $('titleRecoveryStatus');
    this.recoveryResetBtn = $('titleRecoveryReset');
    this.continueBtn = $('titleContinue');
    this.newBtn = $('titleNew');
    this.operationBtn = $('titleOperation');
    this.replayBtn = $('titleReplay');
    this.skyRunBtn = $('titleRun');
    this.fullscreenBtns = [$('titleFullscreen'), $('pauseFullscreen')].filter(Boolean);
    this._confirmNew = false;
    this._confirmRecoveryReset = false;
    this._hasSave = false;
    this._launchBusy = false;
    this._launchBusyLabel = DEFAULT_LAUNCH_LABEL;
    this._savedTitleStatus = null;
    this._launchError = '';
    this._padProfile = 'xbox';
    this._copyTimer = 0;
    this._copyAttempt = 0;
    this._downloadTimer = 0;
    this._recoveryGen = 0;
    this._restoreAttemptId = 0;
    this._recoveryStatusOwner = null;
    this._recoveryStatusRev = 0;
    this._lastQuarantineGen = storage.quarantineGen;
    this._controlsRendered = false;
    this._loadControlsRegistry = typeof handlers?.loadControlsRegistry === 'function'
      ? handlers.loadControlsRegistry
      : loadControlsRegistry;
    this._controlsMod = null;
    this._controlsLoadPromise = null;
    this.setStorageStatus(storage.status);

    const on = (id, fn) => $(id)?.addEventListener('click', fn);
    this.newBtn.addEventListener('blur', () => {
      if (!this._confirmNew) return;
      this._confirmNew = false;
      this.newBtn.textContent = 'New expedition';
      this.newBtn.classList.remove('danger');
    });
    this.recoveryResetBtn?.addEventListener('blur', () => this._resetRecoveryConfirmation());
    on('titleContinue', () => {
      if (storage.writeLocked || this._launchBusy) return;
      handlers.onStart('continue');
    });
    on('titleNew', () => {
      if (storage.writeLocked || this._launchBusy) return;
      if (this._hasSave && !this._confirmNew) {
        this._confirmNew = true;
        this.newBtn.textContent = 'Erase progress and start over?';
        this.newBtn.classList.add('danger');
        this.newBtn.focus({ preventScroll: true });
        return;
      }
      const confirmedErase = Boolean(this._confirmNew);
      handlers.onStart('new', { confirmedErase });
    });
    on('titleOperation', () => {
      if (storage.writeLocked || this._launchBusy) return;
      handlers.onOperation();
    });
    on('titleReplay', () => {
      if (storage.writeLocked || this._launchBusy) return;
      handlers.onStart('replay');
    });
    on('titleRun', () => {
      if (this._launchBusy) return;
      handlers.onSkyRun?.();
    });
    on('titleHow', () => this._showTitleControls(true));
    on('titleClose', () => this._showTitleControls(false));
    on('titleRecoveryCopy', () => this._copyCorruptBackup());
    on('titleRecoveryDownload', () => this._downloadCorruptBackup());
    on('titleRecoveryImport', () => {
      if (!this.recoveryFileInput) return;
      this.recoveryFileInput.value = '';
      this.recoveryFileInput.click();
    });
    this.recoveryFileInput?.addEventListener('change', (e) => {
      const file = e.target?.files?.[0];
      if (file) this._importCorruptBackupFile(file);
    });
    on('titleRecoveryPasteToggle', () => this._togglePasteRecovery());
    on('titleRecoveryPasteCancel', () => this._setPasteRecoveryOpen(false, { focusToggle: true }));
    on('titleRecoveryRestore', () => this._restoreCorruptBackup(this.recoveryPasteInput?.value ?? ''));
    this.recoveryPasteInput?.addEventListener('input', () => {
      if (this.recoveryStatus && !this.recoveryStatus.hidden) this._setRecoveryStatus('');
    });
    on('titleRecoveryReset', () => {
      if (!this._confirmRecoveryReset) {
        this._confirmRecoveryReset = true;
        this.recoveryResetBtn.textContent = 'Erase damaged save and start over?';
        this.recoveryResetBtn.focus({ preventScroll: true });
        return;
      }
      this._resetRecoveryConfirmation();
      this._resetCopyFeedback();
      this._bumpRecoveryGen();
      this._restoreAttemptId += 1;
      this._setPasteRecoveryOpen(false);
      this._setRecoveryStatus('');
      handlers.onClearCorruptSave?.();
      if (this.titleOpen) this.newBtn?.focus({ preventScroll: true });
    });
    this.titleEl.addEventListener('keydown', e => {
      // Holding Enter must never serve as a second press to erase progress.
      if (e.repeat && e.key === 'Enter' && (e.target === this.newBtn || e.target === this.recoveryResetBtn)) {
        e.preventDefault();
        return;
      }
      if (e.code === 'Escape' && this.closeControls()) {
        e.preventDefault();
        return;
      }
      if (e.code.startsWith('Arrow') && !this.titleEl.classList.contains('show-controls')) {
        const target = e.target;
        if (target === this.recoveryPasteInput || target === this.recoveryFileInput
          || target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT') {
          return;
        }
        e.preventDefault();
        this.moveFocus(['ArrowUp', 'ArrowLeft'].includes(e.code) ? -1 : 1);
      }
    });
    on('pauseControlsBtn', () => this._showPauseControls(true));
    on('pauseControlsBack', () => this._showPauseControls(false));
    on('pauseClose', () => handlers.onResume());
    on('pauseResume', () => handlers.onResume());
    on('pausePilot', () => handlers.onPilot?.());
    on('pauseMap', () => handlers.onMap?.());
    on('pauseSynth', () => handlers.onSynth?.());
    on('pauseSettings', () => handlers.onSettings());
    on('pauseCodex', () => handlers.onCodex());
    on('pausePack', () => handlers.onPack());
    on('pausePhoto', () => handlers.onPhoto());
    on('pauseHelp', () => handlers.onHelp?.());
    on('pauseBay', () => handlers.onBay());
    on('pauseTitle', () => handlers.onTitle());
    for (const btn of this.fullscreenBtns) btn.addEventListener('click', () => this.toggleFullscreen());
    if (!document.documentElement.requestFullscreen) for (const btn of this.fullscreenBtns) btn.hidden = true;
    document.addEventListener('fullscreenchange', () => this._syncFullscreen());
    this.pauseEl?.addEventListener('click', (e) => { if (e.target === this.pauseEl) handlers.onResume(); });
    this.pauseEl?.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || this.pauseEl.classList.contains('show-controls')) return;
      if (e.code.startsWith('Arrow') && e.target !== this._pauseControlsEl) {
        e.preventDefault();
        this.moveFocus(['ArrowUp', 'ArrowLeft'].includes(e.code) ? -1 : 1);
        return;
      }
      const shortcut = PAUSE_SHORTCUTS[e.code] || (e.key === '?' && 'pauseHelp');
      if (shortcut && !e.repeat) {
        e.preventDefault();
        // Opening the destination clears menu-open before this event
        // reaches window. Don't let the world shortcut toggle it shut.
        e.stopPropagation();
        $(shortcut)?.click();
      }
    });
    const onControlsClick = (e) => {
      const target = e.target?.closest?.('[data-controls-retry], [data-controls-reload]') || e.target;
      if (target?.dataset?.controlsRetry) {
        void this._ensureControlsTable().catch(() => {});
      } else if (target?.dataset?.controlsReload) {
        if (typeof location !== 'undefined') location.reload();
      }
    };
    this._titleControlsEl = $('titleControls');
    // Native animated keyboard scrolling may stall behind expensive WebGL
    // frames. Page the focused Controls region synchronously instead.
    this._titleControlsEl?.addEventListener('click', onControlsClick);
    this._titleControlsEl?.addEventListener('keydown', (e) => this._handleTitleControlsKeydown(e));
    this._syncTitleControlsFade = () => syncScrollFade(this._titleControlsEl);
    this._titleControlsEl?.addEventListener('scroll', this._syncTitleControlsFade, { passive: true });
    window.addEventListener('resize', this._syncTitleControlsFade);
    if (typeof ResizeObserver !== 'undefined' && this._titleControlsEl) {
      this._titleControlsRO = new ResizeObserver(this._syncTitleControlsFade);
      this._titleControlsRO.observe(this._titleControlsEl);
    }
    this._pauseControlsEl = $('pauseControls');
    this._pauseControlsEl?.addEventListener('click', onControlsClick);
    this._pauseControlsEl?.addEventListener('keydown', (e) => this._handlePauseControlsKeydown(e));
    this._syncPauseControlsFade = () => syncScrollFade(this._pauseControlsEl);
    this._pauseControlsEl?.addEventListener('scroll', this._syncPauseControlsFade, { passive: true });
    window.addEventListener('resize', this._syncPauseControlsFade);
    if (typeof ResizeObserver !== 'undefined' && this._pauseControlsEl) {
      this._pauseControlsRO = new ResizeObserver(this._syncPauseControlsFade);
      this._pauseControlsRO.observe(this._pauseControlsEl);
    }
  }

  _resetRecoveryConfirmation() {
    if (!this._confirmRecoveryReset) return;
    this._confirmRecoveryReset = false;
    if (this.recoveryResetBtn) {
      this.recoveryResetBtn.textContent = 'Clear & start fresh';
    }
  }

  _getControlsRegistryMod() {
    return this._loadControlsRegistry === loadControlsRegistry ? controlsRegistryMod : this._controlsMod;
  }

  _renderControlsStatus(kind) {
    const html = kind === 'error'
      ? '<div class="ctl-error" role="status"><p class="ctl-error-msg">Could not load controls reference. Check your connection and try again, or reload the page.</p><div class="ctl-error-actions"><button type="button" class="ctl-retry-btn" data-controls-retry="true">Retry</button><button type="button" class="ctl-reload-btn" data-controls-reload="true">Reload page</button></div></div>'
      : '<p class="ctl-status" role="status">Loading controls…</p>';
    for (const id of ['titleControls', 'pauseControls']) {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    }
    this._syncTitleControlsFade?.();
    this._syncPauseControlsFade?.();
  }

  _ensureControlsTable() {
    const cached = this._getControlsRegistryMod();
    if (cached) {
      this._renderControlsTable();
      return Promise.resolve(cached);
    }
    if (this._controlsLoadPromise) return this._controlsLoadPromise;
    if (!this._controlsRendered) this._renderControlsStatus('loading');
    const p = Promise.resolve().then(() => this._loadControlsRegistry()).then((mod) => {
      if (!mod || typeof mod.getGroupedMenuControlRows !== 'function') {
        throw new Error('Controls registry unavailable');
      }
      if (this._loadControlsRegistry !== loadControlsRegistry) this._controlsMod = mod;
      this._renderControlsTable();
      return mod;
    }).catch((err) => {
      console.warn('Could not load controls registry:', err);
      if (!this._controlsRendered) this._renderControlsStatus('error');
      throw err;
    }).finally(() => {
      if (this._controlsLoadPromise === p) this._controlsLoadPromise = null;
    });
    this._controlsLoadPromise = p;
    return p;
  }

  _renderControlsTable() {
    const mod = this._getControlsRegistryMod();
    if (!mod) return;
    const padCol = this._padProfile === 'playstation' ? 'PS5 DualSense' : this._padProfile === 'nintendo' ? 'Nintendo Pad' : 'Gamepad';
    const groups = mod.getGroupedMenuControlRows(this._padProfile);
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const formatKbdSeg = (seg) => {
      const m = seg.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      const body = (m ? m[1] : seg).trim();
      const note = m ? ` <span class="ctl-note">(${esc(m[2])})</span>` : '';
      if (/^W\s+A\s+S\s+D$/i.test(body)) {
        return `${['W', 'A', 'S', 'D'].map((k) => `<kbd class="ctl-kbd">${k}</kbd>`).join(' ')}${note}`;
      }
      if (/^Left\s*\/\s*right mouse$/i.test(body)) {
        return `<kbd class="ctl-kbd">Left mouse</kbd> <span class="ctl-sep">/</span> <kbd class="ctl-kbd">Right mouse</kbd>${note}`;
      }
      if (/^Mouse\s+or\s+arrows$/i.test(body)) {
        return `<kbd class="ctl-kbd">Mouse</kbd> <span class="ctl-note">or</span> <span class="ctl-note">arrows</span>${note}`;
      }
      if (/^arrows$/i.test(body)) {
        return `<span class="ctl-note">arrows</span>${note}`;
      }
      const formatted = body
        .split(/(,\s*or\s+|\s+or\s+|,\s*|\s*\/\s*|\s+wheel\b|\s+frame swap\b|\s+on ledge\b)/i)
        .filter(Boolean)
        .map((part) => {
          const t = part.trim();
          if (!t) return '';
          if (/^,\s*or$/i.test(t)) return '<span class="ctl-sep">,</span> <span class="ctl-note">or</span> ';
          if (/^(or|,|\/|wheel|frame swap|on ledge)$/i.test(t)) {
            if (t === ',') return '<span class="ctl-sep">,</span> ';
            if (t === '/') return ' <span class="ctl-sep">/</span> ';
            return ` <span class="ctl-note">${esc(t)}</span> `;
          }
          if (/^mouse$/i.test(t)) return '<span class="ctl-note">mouse</span>';
          if (/^(Left|Right) mouse$/i.test(t)) {
            const cap = t[0].toUpperCase() + t.slice(1).toLowerCase();
            return `<kbd class="ctl-kbd">${esc(cap)}</kbd>`;
          }
          return `<kbd class="ctl-kbd">${esc(t)}</kbd>`;
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      return `${formatted}${note}`;
    };
    const formatPadSeg = (seg, isTouchCol) => {
      const m = seg.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      const body = (m ? m[1] : seg).trim();
      const note = m ? ` <span class="ctl-note">(${esc(m[2])})</span>` : '';
      const cls = isTouchCol ? 'ctl-touch-chip' : 'ctl-pad-chip';
      if (!isTouchCol && !body.includes('→') && body.length <= 16) {
        return `<span class="${cls}">${esc(body)}</span>${note}`;
      }
      if (isTouchCol && /^[A-Z0-9\s/]+$/.test(body) && body.length <= 14) {
        return `<span class="${cls}">${esc(body)}</span>${note}`;
      }
      return `<span class="${isTouchCol ? 'ctl-touch-text' : 'ctl-pad-text'}">${esc(body)}</span>${note}`;
    };
    const formatCell = (text, kind) => {
      const parts = String(text).split(/\s*·\s*/).filter(Boolean);
      const sep = '<span class="ctl-sep" aria-hidden="true">·</span>';
      if (kind === 'kb') return parts.map(formatKbdSeg).join(` ${sep} `);
      if (kind === 'touch') return parts.map((p) => formatPadSeg(p, true)).join(` ${sep} `);
      return parts.map((p) => formatPadSeg(p, false)).join(` ${sep} `);
    };
    const primaryCol = isTouch ? 'Touch' : 'Keyboard';
    const primaryKind = isTouch ? 'touch' : 'kb';
    const sections = groups.map((group) => (
      `<tr class="ctl-cat-row"><th scope="colgroup" colspan="3">${esc(group.title)}</th></tr>${
        group.rows.map(([a, k, g, t]) => (
          `<tr><td>${esc(a)}</td><td>${formatCell(isTouch ? t : k, primaryKind)}</td><td>${formatCell(g, 'pad')}</td></tr>`
        )).join('')}`
    )).join('');
    for (const id of ['titleControls', 'pauseControls']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.innerHTML = `<table><colgroup><col class="ctl-col-action"><col class="ctl-col-primary"><col class="ctl-col-pad"></colgroup><thead><tr><th scope="col">Action</th><th scope="col">${primaryCol}</th><th scope="col">${padCol}</th></tr></thead><tbody>${sections}</tbody></table>`;
    }
    this._controlsRendered = true;
    this._syncTitleControlsFade?.();
    this._syncPauseControlsFade?.();
  }

  setPadProfile(profile, name = '') {
    this._padProfile = profile || 'xbox';
    const controlsOpen = Boolean(
      this.titleEl?.classList?.contains('show-controls')
      || this.pauseEl?.classList?.contains('show-controls')
    );
    if (this._controlsRendered || controlsOpen) {
      void this._ensureControlsTable().catch(() => {});
    }
    const badge = document.getElementById('titlePadBadge');
    if (badge) {
      if (name) {
        const prefix = profile === 'playstation' ? 'PS5 DUALSENSE READY' : 'CONTROLLER READY';
        badge.textContent = `${prefix} · ${name}`;
        badge.classList.add('connected');
        badge.hidden = false;
      } else {
        badge.textContent = 'KEYBOARD + MOUSE   /   PS5 DUALSENSE   /   XBOX';
        badge.classList.remove('connected');
      }
    }
  }

  _showTitleControls(on) {
    this.titleEl.classList.toggle('show-controls', on);
    const opener = document.getElementById('titleHow');
    opener?.setAttribute('aria-expanded', on);
    if (on) {
      void this._ensureControlsTable?.().catch(() => {});
      this.titleEl.scrollTop = 0;
      if (this._titleControlsEl) this._titleControlsEl.scrollTop = 0;
      (this._titleControlsEl || document.getElementById('titleClose'))?.focus({ preventScroll: true });
      this._syncTitleControlsFade?.();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => this._syncTitleControlsFade?.());
    } else {
      opener?.focus();
    }
  }

  _handleControlsKeydown(e, table, sheet, isOpen) {
    if (!isOpen || !table || e.target !== table || e.defaultPrevented ||
        e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // At short viewport heights the table is overflow-visible and the
    // outer menu sheet scrolls. Otherwise the table owns the scroll.
    const overflowY = getComputedStyle(table).overflowY;
    const scroller = table.scrollHeight > table.clientHeight && /^(auto|scroll|overlay)$/.test(overflowY)
      ? table : sheet;
    if (!scroller) return;
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (!maxTop) return;
    const page = Math.max(1, scroller.clientHeight - 40);
    let next;
    switch (e.key) {
      case 'ArrowDown': next = scroller.scrollTop + 40; break;
      case 'ArrowUp': next = scroller.scrollTop - 40; break;
      case 'PageDown': next = scroller.scrollTop + page; break;
      case 'PageUp': next = scroller.scrollTop - page; break;
      case 'Home': next = 0; break;
      case 'End': next = maxTop; break;
      default: return;
    }
    e.preventDefault();
    scroller.scrollTop = Math.max(0, Math.min(maxTop, next));
  }

  _handleTitleControlsKeydown(e) {
    const isOpen = this.titleOpen && Boolean(this.titleEl?.classList?.contains('show-controls'));
    this._handleControlsKeydown(e, this._titleControlsEl, this.titleEl, isOpen);
  }

  _handlePauseControlsKeydown(e) {
    this._handleControlsKeydown(e, this._pauseControlsEl, this.pauseEl, this.pauseOpen);
  }

  _showPauseControls(on) {
    this.pauseEl.classList.toggle('show-controls', on);
    const opener = document.getElementById('pauseControlsBtn');
    opener?.setAttribute('aria-expanded', on);
    if (on) {
      void this._ensureControlsTable?.().catch(() => {});
      this.pauseEl.scrollTop = 0;
      if (this._pauseControlsEl) this._pauseControlsEl.scrollTop = 0;
      (this._pauseControlsEl || document.getElementById('pauseControlsBack'))?.focus({ preventScroll: true });
      this._syncPauseControlsFade?.();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => this._syncPauseControlsFade?.());
    } else {
      // Rotating a phone or resizing can move the table back into the
      // two-column layout, where the dedicated Controls button is hidden.
      (isVisible(opener) ? opener : document.getElementById('pauseResume'))?.focus();
    }
  }

  // Esc or gamepad Back dismisses the active subview or erase prompt first.
  closeControls() {
    if (this.titleOpen && this.recoveryPastePanel && !this.recoveryPastePanel.hidden) {
      this._setPasteRecoveryOpen(false, { focusToggle: true });
    } else if (this.titleOpen && this.titleEl.classList.contains('show-controls')) this._showTitleControls(false);
    else if (this.titleOpen && this._confirmNew) this.continueBtn.focus();
    else if (this.titleOpen && this._confirmRecoveryReset) this._resetRecoveryConfirmation();
    else if (this.pauseOpen && this.pauseEl.classList.contains('show-controls')) this._showPauseControls(false);
    else return false;
    return true;
  }

  get titleOpen() { return Boolean(this.titleEl && !this.titleEl.hidden); }
  get pauseOpen() { return Boolean(this.pauseEl && !this.pauseEl.hidden); }
  get open() { return this.titleOpen || this.pauseOpen; }

  _sync() {
    document.body.classList.toggle('menu-open', this.open);
    document.body.classList.toggle('title-open', this.titleOpen);
    this.handlers.onChange?.(this.open);
  }

  // save: null for a fresh browser, else { chapter, chapterTitle, rank, score, maxScore, complete }
  showTitle(save) {
    if (!this.titleEl) return;
    this._bumpRecoveryGen();
    this._restoreAttemptId += 1;
    this._launchBusy = false;
    this._savedTitleStatus = null;
    this._renderSave(save);
    this.setStorageStatus(storage.status);
    this.titleEl.classList.remove('show-controls');
    document.getElementById('titleHow')?.setAttribute('aria-expanded', 'false');
    if (this._titleControlsEl) this._titleControlsEl.scrollTop = 0;
    if (this.pauseEl) {
      this.pauseEl.hidden = true;
      releaseFocus(this.pauseEl, { restore: false });
    }
    this.titleEl.hidden = false;
    this.titleEl.classList.remove('leaving');
    this._sync();
    const initial = storage.writeLocked
      ? (this.recoveryCopyBtn || this.recoveryResetBtn)
      : (save ? this.continueBtn : this.newBtn);
    trapFocus(this.titleEl, { initial, returnTo: null });
  }

  setStorageStatus(status = storage.status) {
    const state = Object.hasOwn(STORAGE_BADGES, status) ? status : STORAGE_STATES.OK;
    const locked = state === STORAGE_STATES.CORRUPT || storage.writeLocked;
    const quarantineChanged = storage.quarantineGen !== this._lastQuarantineGen;
    if (state !== STORAGE_STATES.CORRUPT || quarantineChanged) {
      this._bumpRecoveryGen();
      this._lastQuarantineGen = storage.quarantineGen;
    }
    if (this.storageBadge) {
      this.storageBadge.textContent = STORAGE_BADGES[state];
      this.storageBadge.dataset.status = state;
    }
    if (this.storageNote) {
      const note = STORAGE_NOTES[state] || '';
      this.storageNote.textContent = note;
      this.storageNote.hidden = !note;
    }
    this._syncLaunchButtons(locked);
    if (locked && this._confirmNew && this.newBtn) {
      this._confirmNew = false;
      this.newBtn.textContent = this._hasSave ? 'New expedition' : 'Begin expedition';
      this.newBtn.classList.remove('danger');
    }
    if (this.recoveryBanner) {
      const wasVisible = !this.recoveryBanner.hidden;
      const show = state === STORAGE_STATES.CORRUPT;
      this.recoveryBanner.hidden = !show;
      if (!show) {
        this._resetRecoveryConfirmation();
        this._resetCopyFeedback();
        this._setPasteRecoveryOpen(false);
        this._setRecoveryStatus('');
      } else if (quarantineChanged) {
        this._resetRecoveryConfirmation();
        this._resetCopyFeedback();
        this._setRecoveryStatus('');
      }
      if (this.titleOpen) {
        const active = document.activeElement;
        if (locked && active?.disabled && this.titleEl.contains(active)) {
          (this.recoveryCopyBtn || this.recoveryResetBtn)?.focus({ preventScroll: true });
        } else if (wasVisible && !show && this.recoveryBanner.contains(active)) {
          (this._hasSave ? this.continueBtn : this.newBtn)?.focus({ preventScroll: true });
        }
      }
    }
  }

  _syncLaunchButtons(writeLocked = storage.writeLocked) {
    const disabled = Boolean(writeLocked || this._launchBusy);
    for (const btn of [this.continueBtn, this.newBtn, this.operationBtn, this.replayBtn]) {
      if (!btn) continue;
      btn.disabled = disabled;
      if (writeLocked) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
      if (this._launchBusy) btn.setAttribute('aria-busy', 'true');
      else btn.removeAttribute('aria-busy');
    }
    if (this.skyRunBtn) {
      this.skyRunBtn.disabled = Boolean(this._launchBusy);
      if (this._launchBusy) this.skyRunBtn.setAttribute('aria-busy', 'true');
      else this.skyRunBtn.removeAttribute('aria-busy');
    }
  }

  setLaunchError(message) {
    this._launchError = message ? String(message) : '';
    if (this.titleStatus) {
      this.titleStatus.classList?.toggle('launch-error', Boolean(this._launchError));
      if (!this._launchBusy) {
        if (this._launchError) this.titleStatus.textContent = this._launchError;
        else if (this._savedTitleStatus !== null) this.titleStatus.textContent = this._savedTitleStatus;
      }
    }
  }

  setLaunchBusy(busy, label = DEFAULT_LAUNCH_LABEL) {
    const next = Boolean(busy);
    const nextLabel = label || DEFAULT_LAUNCH_LABEL;
    if (this._launchBusy === next) {
      if (next && this._launchBusyLabel !== nextLabel) {
        this._launchBusyLabel = nextLabel;
        if (this.titleStatus) this.titleStatus.textContent = nextLabel;
      }
      return;
    }
    this._launchBusy = next;
    this._launchBusyLabel = next ? nextLabel : DEFAULT_LAUNCH_LABEL;
    this._syncLaunchButtons();
    if (this.titleStatus) {
      if (next) {
        if (!this._launchError) this._savedTitleStatus = this.titleStatus.textContent;
        this._launchError = '';
        this.titleStatus.classList?.remove('launch-error');
        this.titleStatus.textContent = this._launchBusyLabel;
      } else if (this._launchError) {
        this.titleStatus.classList?.add('launch-error');
        this.titleStatus.textContent = this._launchError;
      } else if (this._savedTitleStatus !== null) {
        this.titleStatus.classList?.remove('launch-error');
        this.titleStatus.textContent = this._savedTitleStatus;
        this._savedTitleStatus = null;
      }
    }
  }

  _getCorruptBackup() {
    return this.handlers.getCorruptBackup?.() ?? storage.corruptBackup ?? '';
  }

  _resetCopyFeedback() {
    clearTimeout(this._copyTimer);
    this._copyTimer = 0;
    if (this.recoveryCopyBtn) this.recoveryCopyBtn.textContent = 'Copy backup';
  }

  _copyCorruptBackup() {
    const btn = this.recoveryCopyBtn;
    if (!btn) return;
    const raw = this._getCorruptBackup();
    const attempt = ++this._copyAttempt;
    const gen = this._recoveryGen;
    const statusRev = this._recoveryStatusRev;
    const expectedGen = storage.quarantineGen;
    const expectedRaw = storage.corruptBackup;
    const wasLocked = storage.writeLocked;
    const isStale = () => (
      attempt !== this._copyAttempt
      || gen !== this._recoveryGen
      || storage.quarantineGen !== expectedGen
      || storage.corruptBackup !== expectedRaw
      || (wasLocked && !storage.writeLocked)
      || !this.titleOpen
      || Boolean(this.recoveryBanner?.hidden)
    );
    const flash = (label) => {
      btn.textContent = label;
      clearTimeout(this._copyTimer);
      this._copyTimer = setTimeout(() => { btn.textContent = 'Copy backup'; }, 2000);
    };
    const onSuccess = () => {
      if (isStale()) return;
      if (this._recoveryStatusOwner === 'copy') this._setRecoveryStatus('');
      flash('Copied backup');
    };
    const onFail = () => {
      if (isStale()) return;
      flash('Copy failed');
      if (this._recoveryStatusRev === statusRev || this._recoveryStatusOwner === 'copy') {
        this._setRecoveryStatus('Could not copy to clipboard — use "Download backup" instead.', 'copy');
      }
    };
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      try {
        Promise.resolve(navigator.clipboard.writeText(raw)).then(onSuccess, onFail);
      } catch {
        onFail();
      }
    } else {
      onFail();
    }
  }

  _downloadCorruptBackup() {
    const btn = this.recoveryDownloadBtn;
    const raw = this._getCorruptBackup();
    try {
      const blob = new Blob([raw], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'vibes-save-backup.txt';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (btn) {
        btn.textContent = 'Downloaded';
        clearTimeout(this._downloadTimer);
        this._downloadTimer = setTimeout(() => { btn.textContent = 'Download backup'; }, 2000);
      }
    } catch {
      if (btn) btn.textContent = 'Download failed';
    }
  }

  _setRecoveryStatus(message = '', owner = null) {
    if (!this.recoveryStatus) return;
    this._recoveryStatusOwner = message ? owner : null;
    this._recoveryStatusRev += 1;
    this.recoveryStatus.textContent = message;
    this.recoveryStatus.hidden = !message;
  }

  _setPasteRecoveryOpen(open, { focusToggle = false } = {}) {
    if (!this.recoveryPastePanel) return;
    this.recoveryPastePanel.hidden = !open;
    this.recoveryPasteToggleBtn?.setAttribute('aria-expanded', String(open));
    if (open) {
      this.recoveryPasteInput?.focus({ preventScroll: true });
    } else if (focusToggle) {
      this.recoveryPasteToggleBtn?.focus({ preventScroll: true });
    }
  }

  _togglePasteRecovery() {
    if (!this.recoveryPastePanel) return;
    const open = this.recoveryPastePanel.hidden;
    this._setPasteRecoveryOpen(open, { focusToggle: !open });
  }

  _bumpRecoveryGen() {
    this._recoveryGen += 1;
    return this._recoveryGen;
  }

  _importCorruptBackupFile(file) {
    if (!file) return Promise.resolve(null);
    const expectedRaw = storage.corruptBackup;
    const expectedGen = storage.quarantineGen;
    if (!storage.writeLocked || typeof expectedRaw !== 'string') {
      return Promise.resolve({ ok: false, stale: true, error: 'not-corrupt', message: null });
    }
    const gen = this._bumpRecoveryGen();
    const readText = typeof file.text === 'function'
      ? file.text()
      : new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(reader.error || new Error('read failed'));
          reader.readAsText(file);
        });
    const isStale = () => (
      gen !== this._recoveryGen
      || !storage.writeLocked
      || storage.quarantineGen !== expectedGen
      || storage.corruptBackup !== expectedRaw
      || !this.titleOpen
      || Boolean(this.recoveryBanner?.hidden)
    );
    return readText.then(
      (text) => {
        if (isStale()) return { ok: false, stale: true, error: 'stale-import', message: null };
        return this._restoreCorruptBackup(text, { expectedRaw, expectedGen });
      },
      () => {
        if (isStale()) return { ok: false, stale: true, error: 'stale-import', message: null };
        this._bumpRecoveryGen();
        this._setRecoveryStatus('Could not read the selected backup file.', 'import');
        return { ok: false, error: 'read-failed' };
      },
    );
  }

  _restoreCorruptBackup(rawText, opts) {
    const expectedRaw = opts?.expectedRaw !== undefined ? opts.expectedRaw : storage.corruptBackup;
    const expectedGen = opts?.expectedGen !== undefined ? opts.expectedGen : storage.quarantineGen;
    const restoreOpts = { ...opts, expectedRaw, expectedGen };
    this._bumpRecoveryGen();
    const attemptId = ++this._restoreAttemptId;
    const applyResult = (res, isAsync) => {
      if (isAsync && attemptId !== this._restoreAttemptId) {
        return { ok: false, stale: true, error: 'stale-restore', message: null };
      }
      if (!res?.ok) {
        if (
          storage.writeLocked
          && this.recoveryBanner
          && !this.recoveryBanner.hidden
          && (!isAsync || (storage.quarantineGen === expectedGen && storage.corruptBackup === expectedRaw && this.titleOpen))
        ) {
          this._setRecoveryStatus(res?.message || 'Save data could not be restored.', 'restore');
        }
        return res;
      }
      if (this.recoveryPasteInput) this.recoveryPasteInput.value = '';
      this._setPasteRecoveryOpen(false);
      this._setRecoveryStatus('');
      if (this.titleOpen) {
        (this._hasSave ? this.continueBtn : this.newBtn)?.focus({ preventScroll: true });
      }
      return res;
    };
    const res = this.handlers.onRestoreCorruptSave
      ? this.handlers.onRestoreCorruptSave(rawText, restoreOpts)
      : storage.restoreCorrupt(rawText, restoreOpts);
    if (res && typeof res.then === 'function') {
      return res.then(
        (resolved) => applyResult(resolved, true),
        () => applyResult({ ok: false, error: 'restore-failed', message: 'Save data could not be restored.' }, true),
      );
    }
    return applyResult(res, false);
  }

  // Another tab changed the stored expedition while the title is open: redraw
  // Continue / New and the status line in place, without moving focus or
  // leaving the controls overlay or a Sky Run screen.
  updateTitleSave(save) {
    if (!this.titleOpen) return;
    this._bumpRecoveryGen();
    const had = document.activeElement;
    this._renderSave(save);
    if ((had?.hidden || had?.disabled) && this.titleEl.contains(had)) {
      const target = storage.writeLocked
        ? (this.recoveryCopyBtn || this.recoveryResetBtn)
        : (this._hasSave ? this.continueBtn : this.newBtn);
      target?.focus({ preventScroll: true });
    }
  }

  _renderSave(save) {
    this._hasSave = Boolean(save);
    this._confirmNew = false;
    this._launchError = '';
    this.titleStatus?.classList?.remove('launch-error');
    this.newBtn.classList.remove('danger');
    this.replayBtn.hidden = !save || Boolean(save.provisional);
    document.querySelector('#titleOperation span').textContent = save ? 'Side mission' : 'Combat start';
    if (save?.provisional) {
      this.continueBtn.hidden = false;
      this.newBtn.textContent = 'New expedition';
      this.newBtn.classList.remove('accent');
      this.titleStatus.textContent = save.state === 'error'
        ? 'Saved expedition detected — could not read save details. Continue or confirm New expedition.'
        : 'Saved expedition detected — loading save details…';
    } else if (save) {
      this.continueBtn.hidden = false;
      this.newBtn.textContent = 'New expedition';
      this.newBtn.classList.remove('accent');
      this.titleStatus.textContent = save.complete
        ? `Expedition complete · Survey rank ${save.rank} · ${save.score}/${save.maxScore} surveyed`
        : `Chapter ${save.chapter} · ${save.chapterTitle} · ${save.score}/${save.maxScore} surveyed`;
    } else {
      this.continueBtn.hidden = true;
      this.newBtn.textContent = 'Begin expedition';
      this.newBtn.classList.add('accent');
      this.titleStatus.textContent = 'Five sleepers. One wake signal. Find out why Serath went quiet.';
    }
    if (this._launchBusy && this.titleStatus) {
      this._savedTitleStatus = this.titleStatus.textContent;
      this.titleStatus.textContent = this._launchBusyLabel || DEFAULT_LAUNCH_LABEL;
    }
  }

  hideTitle() {
    if (!this.titleOpen) return;
    this._bumpRecoveryGen();
    this._restoreAttemptId += 1;
    this._launchError = '';
    this.titleStatus?.classList?.remove('launch-error');
    this.titleEl.hidden = true;
    releaseFocus(this.titleEl, { restore: false }); // the caller focuses the world
    this._sync();
  }

  showPause(on) {
    if (!this.pauseEl || this.titleOpen || this.pauseOpen === on) return;
    this.pauseEl.hidden = !on;
    this.pauseEl.classList.remove('show-controls');
    document.getElementById('pauseControlsBtn')?.setAttribute('aria-expanded', 'false');
    this._sync();
    if (on) {
      this.pauseEl.scrollTop = 0;
      const column = this.pauseEl.querySelector?.('.pause-col');
      if (column) column.scrollTop = 0;
      this._renderPilot();
      void this._ensureControlsTable?.().catch(() => {});
      if (this._pauseControlsEl) this._pauseControlsEl.scrollTop = 0;
      trapFocus(this.pauseEl, { initial: document.getElementById('pauseResume') });
      this._syncPauseControlsFade?.();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => this._syncPauseControlsFade?.());
    }
    else releaseFocus(this.pauseEl);
  }

  _renderPilot() {
    const status = this.handlers.pauseStatus?.();
    if (!status) return;
    const { level, rank, xpInLevel, xpForNext, maxLevel } = status;
    const capped = level >= maxLevel;
    document.getElementById('pauseRank').textContent = `LV ${level} · ${rank}`;
    document.getElementById('pauseXp').textContent = capped ? 'MAX LEVEL' : `${xpInLevel} / ${xpForNext} XP`;
    document.getElementById('pauseProgress').style.width = capped
      ? '100%' : `${Math.min(100, xpInLevel / Math.max(1, xpForNext) * 100)}%`;
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  _syncFullscreen() {
    for (const btn of this.fullscreenBtns) (btn.querySelector('span') || btn).textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  }

  // Gamepad / keyboard focus stepping through the visible focusable controls of the open menu.
  moveFocus(dir) {
    const root = this.titleOpen ? this.titleEl : this.pauseOpen ? this.pauseEl : null;
    if (!root) return;
    const items = [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.disabled && !el.matches?.(':disabled') && isVisible(el));
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);
    const next = items[(idx + dir + items.length) % items.length];
    next.focus({ preventScroll: true });
    next.scrollIntoView?.({ block: 'nearest' });
  }

  activate() {
    const root = this.titleOpen ? this.titleEl : this.pauseOpen ? this.pauseEl : null;
    if (!root) return;
    const active = document.activeElement;
    const el = root.contains(active) && active.matches?.(FOCUSABLE) && !active.disabled && !active.matches?.(':disabled') && isVisible(active)
      ? active
      : [...root.querySelectorAll(FOCUSABLE)].find((b) => !b.disabled && !b.matches?.(':disabled') && isVisible(b));
    el?.click();
  }
}
