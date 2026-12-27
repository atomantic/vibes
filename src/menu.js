// Title screen and pause menu. Both are plain DOM overlays; the world keeps
// rendering behind them. While either is open the body carries `menu-open`,
// which the rest of the UI treats like an open modal.

import { trapFocus, releaseFocus } from './focusTrap.js';
import { isTouch } from './touchText.js';
import { PAD_GLYPHS } from './gamepad.js';

// Action, keyboard, gamepad builder(g), touch. The table shows touch or keyboard, never both.
function controlRows(profile = 'xbox') {
  const g = PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
  return [
    ['Move · sprint', 'W A S D · Shift', `Left stick · ${g.L3}`, 'Push left thumb further'],
    ['Look · change view', 'Mouse or arrows · V', `Right stick · ${g.R3}`, 'Right thumb'],
    ['Jump · jetpack · climb', 'Space (hold for jets)', `${g.A} (hold for jets)`, 'JUMP · UP'],
    ['Exo-dash · slide or slam', 'Z · C', `${g.RB} · ${g.B} outdoors`, 'DASH · SLIDE / SLAM'],
    ['Draw or holster tool', '1 · 2 · 3 · wheel', `${g.Y} outdoors · ${g.B} indoors`, 'Tool icons'],
    ['Vent hot tool / cycle', 'R', `${g.Y} outdoors`, 'VENT (when hot) · Tool icons'],
    ['Use tool · aim / visor', 'Left mouse or X · right mouse, 4, or Alt', `${g.RT} · ${g.LT}`, 'MINE · FIRE · HOOK'],
    ['Field pack · change tabs', 'B · arrows', `↑ outdoors or ${g.LT} inside · ${g.LB}/${g.RB}`, 'Bag icon'],
    ['Interact · scan · rover · arcade', 'E', g.X, 'Tap it, or the blue button'],
    ['Pilot seat · dock', 'F', g.Y, 'SEAT · DOCK'],
    ['Radar pulse', 'Q', g.LB, 'PING'],
    ['Starcatch (reticle on comet head)', 'G', g.R3, 'STARCATCH'],
    ['Transit · EVA lamp', 'T · L', `${g.RB} on pad or in EVA`, 'TRANSIT · LAMP'],
    ['Rover drive / turbo · reverse', 'W / Shift · S', `${g.RT} / full pull · ${g.LT}`, 'Push left thumb further'],
    ['Rover drift · turret · lights', 'X · mouse or 1 · L', `${g.B} · ${g.RB} · ${g.Y}`, 'DRIFT · FIRE · LIGHTS'],
    ['Fly · descend · brake', 'W A S D · Shift · X', `Left stick · ↓ · ${g.LT}`, 'Left thumb · DOWN'],
    ['Boost · barrel roll · light', 'R · Z · L', `${g.B} · ${g.RB} · ${g.L3}`, 'Push left thumb further'],
    ['Fire · missiles · swap weapon', 'Left / right mouse · C', `${g.RT} · ← · ${g.X}`, 'FIRE · MISSILE · SWAP'],
    ['Galaxy map', 'Y', profile === 'playstation' ? `${g.Touch} in flight` : 'Hub → Galaxy', 'Pause menu'],
    ['Survey map · select · pin', 'N · ←/→ · Enter', `← on surface · ${g.LB}/${g.RB} · ${g.X}`, 'MAP · tap'],
    ['Field Survey Codex', 'K', `Hold ${g.LT}, then ↑ outdoors`, 'SURVEY'],
    ['Tracker · crystal synth', 'J · H', '↑ indoors · ↓ on foot', '◆ goal · pause menu'],
    ['Photo · outside view', 'P · O', '→ · ← on Shearwater', 'Pause menu · Settings'],
    ['Settings · skills', 'I · U', `${g.Menu} · ${g.View}`, 'Pause menu'],
    ['Mission help · pause', '? · Esc', 'Hub → World · Hub → Pause', 'Pause menu · ❚❚'],
  ];
}

const MENU_ITEMS = 'button, a[href]';

export class Menu {
  constructor(handlers) {
    this.handlers = handlers;
    const $ = (id) => document.getElementById(id);
    this.titleEl = $('titleScreen');
    this.pauseEl = $('pauseMenu');
    this.titleStatus = $('titleStatus');
    this.continueBtn = $('titleContinue');
    this.newBtn = $('titleNew');
    this.replayBtn = $('titleReplay');
    this.fullscreenBtns = [$('titleFullscreen'), $('pauseFullscreen')].filter(Boolean);
    this._confirmNew = false;
    this._hasSave = false;
    this._padProfile = 'xbox';
    this._renderControlsTable();

    const on = (id, fn) => $(id)?.addEventListener('click', fn);
    this.newBtn.addEventListener('blur', () => {
      if (!this._confirmNew) return;
      this._confirmNew = false;
      this.newBtn.textContent = 'New expedition';
      this.newBtn.classList.remove('danger');
    });
    on('titleContinue', () => handlers.onStart('continue'));
    on('titleNew', () => {
      if (this._hasSave && !this._confirmNew) {
        this._confirmNew = true;
        this.newBtn.textContent = 'Erase progress and start over?';
        this.newBtn.classList.add('danger');
        return;
      }
      handlers.onStart('new');
    });
    on('titleOperation', () => handlers.onOperation());
    on('titleReplay', () => handlers.onStart('replay'));
    on('titleHow', () => this._showTitleControls(true));
    on('titleClose', () => this._showTitleControls(false));
    this.titleEl.addEventListener('keydown', e => {
      if (e.code === 'Escape' && this.titleEl.classList.contains('show-controls')) this._showTitleControls(false);
      if (e.code.startsWith('Arrow')) {
        e.preventDefault();
        this.moveFocus(['ArrowUp', 'ArrowLeft'].includes(e.code) ? -1 : 1);
      }
    });
    on('pauseControlsBtn', () => this._showPauseControls(true));
    on('pauseControlsBack', () => this._showPauseControls(false));
    on('pauseResume', () => handlers.onResume());
    on('pauseSettings', () => handlers.onSettings());
    on('pauseCodex', () => handlers.onCodex());
    on('pauseOperation', () => handlers.onReceiver());
    on('pausePack', () => handlers.onPack());
    on('pauseSkills', () => handlers.onSkills?.());
    on('pauseGalaxy', () => handlers.onGalaxy?.());
    on('pauseSynth', () => handlers.onSynth());
    on('pausePhoto', () => handlers.onPhoto());
    on('pauseHelp', () => handlers.onHelp?.());
    on('pauseBay', () => handlers.onBay());
    on('pauseTitle', () => handlers.onTitle());
    for (const btn of this.fullscreenBtns) btn.addEventListener('click', () => this.toggleFullscreen());
    if (!document.documentElement.requestFullscreen) for (const btn of this.fullscreenBtns) btn.hidden = true;
    document.addEventListener('fullscreenchange', () => this._syncFullscreen());
    this.pauseEl?.addEventListener('click', (e) => { if (e.target === this.pauseEl) handlers.onResume(); });
  }

  _renderControlsTable() {
    const padCol = this._padProfile === 'playstation' ? 'PS5 DualSense' : this._padProfile === 'nintendo' ? 'Nintendo Pad' : 'Gamepad';
    const rows = controlRows(this._padProfile);
    for (const id of ['titleControls', 'pauseControls']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.innerHTML = `<table><thead><tr><th scope="col">Action</th><th scope="col">${isTouch ? 'Touch' : 'Keyboard'}</th><th scope="col">${padCol}</th></tr></thead><tbody>${
        rows.map(([a, k, g, t]) => `<tr><td>${a}</td><td>${isTouch ? t : k}</td><td>${g}</td></tr>`).join('')}</tbody></table>`;
    }
  }

  setPadProfile(profile, name = '') {
    this._padProfile = profile || 'xbox';
    this._renderControlsTable();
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
    document.getElementById('titleHow').setAttribute('aria-expanded', on);
    document.getElementById(on ? 'titleClose' : 'titleHow').focus();
  }

  _showPauseControls(on) {
    this.pauseEl.classList.toggle('show-controls', on);
    document.getElementById('pauseControlsBtn').setAttribute('aria-expanded', on);
    document.getElementById(on ? 'pauseControlsBack' : 'pauseControlsBtn').focus();
  }

  // Gamepad B: close whichever Controls drawer is showing, returning focus to
  // the button that opened it. False when no drawer was open.
  closeControls() {
    if (this.titleOpen && this.titleEl.classList.contains('show-controls')) this._showTitleControls(false);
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
    this._renderSave(save);
    this.titleEl.classList.remove('show-controls');
    if (this.pauseEl) {
      this.pauseEl.hidden = true;
      releaseFocus(this.pauseEl, { restore: false });
    }
    this.titleEl.hidden = false;
    this.titleEl.classList.remove('leaving');
    this._sync();
    trapFocus(this.titleEl, { initial: save ? this.continueBtn : this.newBtn, returnTo: null });
  }

  // Another tab changed the stored expedition while the title is open: redraw
  // Continue / New and the status line in place, without moving focus or
  // leaving the controls overlay or a Sky Run screen.
  updateTitleSave(save) {
    if (!this.titleOpen) return;
    const had = document.activeElement;
    this._renderSave(save);
    if (had?.hidden && this.titleEl.contains(had)) this.newBtn.focus({ preventScroll: true });
  }

  _renderSave(save) {
    this._hasSave = Boolean(save);
    this._confirmNew = false;
    this.newBtn.classList.remove('danger');
    this.replayBtn.hidden = !save;
    document.querySelector('#titleOperation span').textContent = save ? 'Side mission' : 'Combat start';
    if (save) {
      this.continueBtn.hidden = false;
      this.newBtn.textContent = 'New expedition';
      this.newBtn.classList.remove('accent');
      this.titleStatus.textContent = save.complete
        ? `Expedition complete · ${save.rank} · ${save.score}/${save.maxScore} surveyed`
        : `Chapter ${save.chapter} · ${save.chapterTitle} · ${save.score}/${save.maxScore} surveyed`;
    } else {
      this.continueBtn.hidden = true;
      this.newBtn.textContent = 'Begin expedition';
      this.newBtn.classList.add('accent');
      this.titleStatus.textContent = 'Five sleepers. One wake signal. Find out why Serath went quiet.';
    }
  }

  hideTitle() {
    if (!this.titleOpen) return;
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
    if (on) trapFocus(this.pauseEl, { initial: document.getElementById('pauseResume') });
    else releaseFocus(this.pauseEl);
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  _syncFullscreen() {
    for (const btn of this.fullscreenBtns) (btn.querySelector('span') || btn).textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  }

  // Gamepad / keyboard focus stepping through the visible buttons and links of the open menu.
  moveFocus(dir) {
    const root = this.titleOpen ? this.titleEl : this.pauseOpen ? this.pauseEl : null;
    if (!root) return;
    const items = [...root.querySelectorAll(MENU_ITEMS)].filter((b) => !b.hidden && !b.disabled && b.offsetParent !== null);
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);
    items[(idx + dir + items.length) % items.length].focus({ preventScroll: true });
  }

  activate() {
    const root = this.titleOpen ? this.titleEl : this.pauseOpen ? this.pauseEl : null;
    if (!root) return;
    const el = root.contains(document.activeElement) && document.activeElement.matches(MENU_ITEMS)
      ? document.activeElement
      : root.querySelector('button:not([hidden])');
    el?.click();
  }
}
