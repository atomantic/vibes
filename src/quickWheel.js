// Cyberpunk 2077 / Borderlands 4-inspired 8-Slice Tactical Quick-Wheel with
// live tactical slow-mo (0.22× dilation on foot). Supports mouse pointer,
// keyboard digits 1–8, gamepad stick angle selection, and touch taps.
// Lazy-loaded via expeditionModules.js so title-first Sky Run boot stays light.

export const WHEEL_SLICES = Object.freeze([
  { id: 'loadout-1', key: '1', label: 'LOADOUT I', sub: 'Preset Alpha', color: '#7ef6ff', angleDeg: -90 },
  { id: 'loadout-2', key: '2', label: 'LOADOUT II', sub: 'Preset Beta', color: '#ffd166', angleDeg: -45 },
  { id: 'loadout-3', key: '3', label: 'LOADOUT III', sub: 'Preset Gamma', color: '#d49bff', angleDeg: 0 },
  { id: 'ordnance', key: '4', label: 'ORDNANCE', sub: 'Cycle Payload', color: '#ff8c5a', angleDeg: 45 },
  { id: 'skill', key: '5', label: 'ACTION SKILL', sub: 'Cycle Ultimate', color: '#ff5c93', angleDeg: 90 },
  { id: 'wingman', key: '6', label: 'PIP-1 MODE', sub: 'Cycle Wingman', color: '#6ff0b4', angleDeg: 135 },
  { id: 'speeder', key: '7', label: 'ZEPHYR-9', sub: 'Summon Bike', color: '#7ce8ff', angleDeg: 180 },
  { id: 'companion', key: '8', label: 'GLIMMER', sub: 'Call / Pet', color: '#ffe488', angleDeg: -135 },
]);

export function sliceIndexForVector(dx, dy, deadzone = 0.22) {
  const len = Math.hypot(dx, dy);
  if (len < deadzone) return -1;
  // Angle in degrees where -90 is up (slice 0), clockwise in 45° steps
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  deg = (deg + 90 + 22.5 + 360) % 360;
  return Math.floor(deg / 45) % WHEEL_SLICES.length;
}

export class TacticalQuickWheel {
  constructor(rootEl, { onSelect = null, onToggle = null, getSubtitles = null } = {}) {
    this.el = rootEl || null;
    this.onSelect = onSelect;
    this.onToggle = onToggle;
    this.getSubtitles = getSubtitles;
    this.open = false;
    this.selected = 0;
    this._buttons = [];
    this._centerTitle = null;
    this._centerSub = null;
    if (this.el) this._build();
  }

  _build() {
    this.el.innerHTML = '';
    const ring = document.createElement('div');
    ring.className = 'qw-ring';
    const center = document.createElement('div');
    center.className = 'qw-center';
    center.innerHTML = '<small class="qw-kicker">TACTICAL WHEEL · SLOW-MO</small><b class="qw-title">LOADOUT I</b><span class="qw-sub">Preset Alpha</span><span class="qw-hint">CLICK · 1–8 · ESC</span>';
    this._centerTitle = center.querySelector('.qw-title');
    this._centerSub = center.querySelector('.qw-sub');
    ring.appendChild(center);

    this._buttons = WHEEL_SLICES.map((slice, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qw-slice';
      btn.dataset.wheelSlice = slice.id;
      btn.style.setProperty('--slice-col', slice.color);
      const rad = (slice.angleDeg * Math.PI) / 180;
      const rx = Math.round(Math.cos(rad) * 142);
      const ry = Math.round(Math.sin(rad) * 142);
      btn.style.setProperty('--tx', `${rx}px`);
      btn.style.setProperty('--ty', `${ry}px`);
      btn.innerHTML = `<kbd>${slice.key}</kbd><b>${slice.label}</b><small>${slice.sub}</small>`;
      btn.onpointerenter = () => this.highlight(i);
      btn.onclick = (e) => {
        e.stopPropagation();
        this.confirm(i);
      };
      ring.appendChild(btn);
      return btn;
    });

    this.el.appendChild(ring);
    this.el.onclick = (e) => {
      if (e.target === this.el) this.close();
    };
  }

  refreshLabels() {
    const subs = this.getSubtitles?.() || {};
    for (let i = 0; i < WHEEL_SLICES.length; i++) {
      const slice = WHEEL_SLICES[i];
      const sub = subs[slice.id] || slice.sub;
      const btn = this._buttons[i];
      const sm = btn?.querySelector?.('small');
      if (sm && sm.textContent !== sub) sm.textContent = sub;
    }
    this._syncCenter();
  }

  _syncCenter() {
    const slice = WHEEL_SLICES[this.selected] || WHEEL_SLICES[0];
    const subs = this.getSubtitles?.() || {};
    if (this._centerTitle) this._centerTitle.textContent = slice.label;
    if (this._centerSub) this._centerSub.textContent = subs[slice.id] || slice.sub;
    for (let i = 0; i < this._buttons.length; i++) {
      this._buttons[i].classList.toggle('active', i === this.selected);
    }
  }

  highlight(index) {
    if (index < 0 || index >= WHEEL_SLICES.length) return;
    this.selected = index;
    this._syncCenter();
  }

  setStick(dx, dy) {
    if (!this.open) return -1;
    const idx = sliceIndexForVector(dx, dy);
    if (idx >= 0) this.highlight(idx);
    return idx;
  }

  show() {
    if (this.open) return false;
    this.open = true;
    this.refreshLabels();
    if (this.el) this.el.hidden = false;
    this.onToggle?.(true);
    return true;
  }

  close() {
    if (!this.open) return false;
    this.open = false;
    if (this.el) this.el.hidden = true;
    this.onToggle?.(false);
    return true;
  }

  toggle() {
    return this.open ? this.close() : this.show();
  }

  confirm(index = this.selected) {
    const idx = index >= 0 && index < WHEEL_SLICES.length ? index : this.selected;
    const slice = WHEEL_SLICES[idx];
    if (!slice) return null;
    this.selected = idx;
    this.close();
    this.onSelect?.(slice);
    return slice;
  }

  handleKey(code) {
    if (!this.open) return false;
    if (code === 'Escape' || code === 'Backquote' || code === 'Digit8') {
      this.close();
      return true;
    }
    if (code === 'Enter' || code === 'Space') {
      this.confirm(this.selected);
      return true;
    }
    if (/^Digit[1-8]$/.test(code)) {
      const idx = Number(code[5]) - 1;
      this.confirm(idx);
      return true;
    }
    if (code === 'ArrowRight' || code === 'KeyD') {
      this.highlight((this.selected + 1) % WHEEL_SLICES.length);
      return true;
    }
    if (code === 'ArrowLeft' || code === 'KeyA') {
      this.highlight((this.selected + WHEEL_SLICES.length - 1) % WHEEL_SLICES.length);
      return true;
    }
    return false;
  }
}
