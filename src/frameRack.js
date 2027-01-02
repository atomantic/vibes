// Quick-draw overlay. Keep catalog numbers stable as other frames unlock.
// Mount the illustrations once, then move only the selected tab and readout.
import { FRAMES, FRAME_KEYS, equippedFrame, equippedMod, frameStats, frameUnlocked } from './armory.js';
import { frameArt } from './packArt.js';

const TRAITS = {
  rook: 'Low heat', finch: 'Close spread', ibis: 'Piercing', kestrel: 'Slow + shatter',
  helion: 'Splash + burn', shrike: 'Eye hits cool', afterglow: 'Two-hit burst', vortex: 'Pull + prime',
  solaris: 'Melt ramp + burn', tempest: 'Arc chain ×2', glacier: 'Chill → 8m nova', eclipse: 'Crit implode + siphon',
};

export class FrameRack {
  constructor(onPick) {
    const panel = document.createElement('div');
    panel.className = 'frame-rack';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Blaster frames');
    // Keep pointer selection from moving keyboard focus off the world canvas.
    // The native click event still handles pointer, keyboard, and AT activation.
    panel.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      const button = e.target.closest?.('button');
      if (!button || button.hidden) return;
      e.preventDefault();
    });
    panel.innerHTML = `<div class="rack-slots">${FRAMES.map((frame, i) => `
      <button type="button" style="--swatch:${frame.color}" aria-label="Equip ${frame.name}, ${frame.type}">
        <span>${FRAME_KEYS[i] ?? (i + 1)}</span>${frameArt(frame.id)}<strong>${frame.name}</strong>
      </button>`).join('')}</div>
      <div class="rack-readout" role="status" aria-atomic="true"></div>`;
    this.buttons = [...panel.querySelectorAll('button')];
    this.buttons.forEach((button, i) => {
      button.addEventListener('click', () => {
        if (!panel.hidden && onPick(FRAMES[i], this.input)) this.time = 0.65;
      });
    });
    this.panel = panel;
    this.readout = panel.lastElementChild;
    document.getElementById('app').appendChild(panel);
  }

  show(codex, selected, input, preview) {
    const { panel } = this;
    this.input = input;
    this.time = input === 'touch' ? 3 : 1.75;
    const fitted = equippedFrame(codex);
    let count = 0;
    this.buttons.forEach((button, i) => {
      const frame = FRAMES[i];
      button.hidden = !frameUnlocked(codex, frame.id);
      if (!button.hidden) count++;
      button.setAttribute('aria-pressed', String(frame === fitted));
      button.classList.toggle('rack-choice', frame === selected);
    });
    panel.style.setProperty('--slots', count);
    panel.style.setProperty('--rack-color', selected.color);
    const { damage, rpm } = frameStats(codex, selected.id);
    const mod = equippedMod(codex, selected.id);
    const modTag = mod ? ` · ◆ ${mod.name}` : '';
    const hint = preview ? '1–= / wheel · release to fit' : input === 'touch' ? 'Tap to fit'
      : input === 'pad' ? 'Aim + ← / →' : 'Hold ] + 1–=';
    this.readout.innerHTML = frameUnlocked(codex, selected.id)
      ? `<b>${selected.name}</b><em>${selected.element}</em><span>${TRAITS[selected.id] ?? selected.type}${modTag}</span>
        <small>${damage * selected.pellets} DMG · ${rpm} RPM</small><i>${hint}</i>`
      : `<b>${selected.name} locked</b>${selected.source}`;
    panel.hidden = false;
  }

  hide() {
    this.panel.hidden = true;
    if (typeof document !== 'undefined' && this.panel.contains(document.activeElement)) {
      document.activeElement.blur();
      document.getElementById('scene')?.focus({ preventScroll: true });
    }
  }

  update(dt, dismiss) {
    if (this.panel.hidden) return;
    this.time -= dt;
    if (dismiss || this.time <= 0) this.hide();
  }
}
