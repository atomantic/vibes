// The field kit on screen: toolbelt, shield, pickup ticker, what the reticle
// is on, and the pack window (B) with its slots and workbench.
import { isTouch, keyText, padText } from './touchText.js';
import { computeSuitPulseBpm } from './bootUi.js';
import { GEAR, ITEMS, TOOLS } from './inventory.js';
import { createTerminalLoader, renderOptionalStatus } from './optionalView.js';
import { itemArt, frameArt } from './packArt.js';

const $ = (id) => document.getElementById(id);

// Centered on the aim point in CSS pixels. Keep the inner few pixels clear
// even at full recoil so the pilot can track a moving Warden's eye.
const SIGHTS = {
  rook: 'M-13 0h6M7 0h6M0 7v5',
  finch: 'M-15 0h3M12 0h3M-7.5 -13l1.5 2.6M7.5 -13L6 -10.4M-7.5 13l1.5 -2.6M7.5 13L6 10.4',
  ibis: 'M-14 0h9M5 0h9M-10 0v3M10 0v3M0 -9v3',
  kestrel: 'M-12 0h5M7 0h5M0 -12v5M0 7v5M-8 -8l3 3M8 -8l-3 3',
  helion: 'M-15 -4a15 15 0 0 1 30 0M-15 4a15 15 0 0 0 30 0M0 -2v4',
  shrike: 'M-12 -4h4v8h-4M12 -4h-4v8h4',
  afterglow: 'M-13 -5l5 5 -5 5M13 -5l-5 5 5 5M-3 11l3 3 3 -3',
  vortex: 'M0 -13a13 13 0 1 0 0.01 0M-6 0h12M0 -6v12',
  solaris: 'M0 -14l4 5h-8ZM0 14l4 -5h-8ZM-14 0h6M8 0h6',
  tempest: 'M-14 -6l5 6 -5 6M14 -6l-5 6 5 6M0 -13v4M0 9v4',
  glacier: 'M0 -14l11 7v14l-11 7l-11 -7v-14ZM-7 0h3M4 0h3',
  eclipse: 'M-12 -9a12 12 0 0 0 0 18M12 -9a12 12 0 0 1 0 18M-3 0h6M0 -3v6',
};
export { SIGHTS };
const CHARGE_ARC = 'M-9 -9A12.73 12.73 0 1 0 9 -9';
const BOSS_TITLES = ['SOVEREIGN OVERLORD', 'OVERLORD · TRIAD', 'OVERLORD · FORKED SALVO', 'OVERLORD · SOLAR NOVA'];
const BOSS_LABELS = ['Sovereign Overlord', 'Overlord Triad phase', 'Overlord Forked Salvo phase', 'Overlord Solar Nova phase'];

// The shield is the suit's only life pool. The broken ring winds back to
// twelve o'clock as the suit's recharge delay elapses. Each ampoule is one
// automatic rescue. Keep these parts mounted for the entire expedition.
function buildGauge(el) {
  el.replaceChildren();
  const part = (name, parent = el) => {
    const node = document.createElement('div');
    node.className = 'suit-' + name;
    parent.appendChild(node);
    return node;
  };
  const dial = part('dial');
  dial.innerHTML = `<svg viewBox="0 0 54 54" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="m27 1 22.5 13v26L27 53 4.5 40V14Z" fill="currentColor" fill-opacity=".08" stroke-opacity=".45"/>
    <path d="m7.5 19 3-5 5-3m31 24-3 5-5 3" stroke-width="1.6"/>
    <circle cx="27" cy="27" r="18.5" stroke-width="2.5" stroke="#565369"/>
    <circle class="suit-wind" cx="27" cy="27" r="18.5" stroke-width="2.5" pathLength="1" stroke-dasharray="1" transform="rotate(-90 27 27)"/>
    <path d="M16 19 27 15l11 4-1 9c-.6 5-5 8.8-10 12-5-3.2-9.4-7-10-12Z" fill="currentColor" stroke="none"/>
    <path d="m19 21 8 3 8-3-5 6-3 9-3-9Z" fill="#171627" stroke="none"/>
    <path d="M27 3v4m0 40v4M3 27h4m40 0h4" stroke-width="2"/>
  </svg>`;
  const digits = part('digits');
  const value = part('value', digits), max = part('max', digits);
  const readout = part('readout');
  const state = part('state', readout), recovery = part('recovery', readout);
  recovery.innerHTML = `<svg viewBox="0 0 16 16" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true">
    <path d="M14 8a6 6 0 1 1-2-4.5M12 0v4H8M5 8h6M8 5v6"/>
  </svg>`;
  const timer = part('timer', recovery);
  const track = part('track');
  part('trail', track);
  part('fill', track);
  const shards = part('shards', track);
  shards.innerHTML = `<svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
    <path class="suit-crack" d="M8 0l5 5-3 3 6 4M32 0l-4 6 5 2-4 4M58 0l6 4-4 4 5 4M84 0l-5 5 4 3-3 4"/>
  </svg>`;
  const reserve = part('reserve');
  reserve.innerHTML = `<svg viewBox="0 0 38 24" aria-hidden="true">
    ${[1, 2].map((n) => `<g transform="translate(${18 * (n - 1)} 0)" class="suit-cell">
      <path d="M6 2h10m-9 3h8l2 2-4 14H2l4-14Z" fill="none" stroke="currentColor" stroke-width="1.8"/>
      <path d="M8 6h7l1 1-4 13H3L7 7Z" fill="currentColor"/>
      <path d="m11 7-5 7h3l-1 5 5-7h-3Z" fill="#171627"/>
    </g>`).join('')}
  </svg>`;
  const cells = part('cells', reserve);
  return { value, max, state, timer, dial, track, shards, cells };
}

function buildPulse(el) {
  if (!el) return null;
  el.innerHTML = `<svg class="ecg-svg" viewBox="0 0 56 18" fill="none" aria-hidden="true">
    <path class="ecg-base" d="M0 10h12l3-6 4 11 4-8 2 3h31"/>
    <path class="ecg-sweep" pathLength="1" d="M0 10h12l3-6 4 11 4-8 2 3h31"/>
  </svg><span class="ecg-bpm">64</span>`;
  return { bpm: el.querySelector?.('.ecg-bpm') ?? null };
}

export class KitHud {
  // on: { select(id), pack(), build(id), drop(item, n), deploy(id), trackLocker(id), fabricated(), vent(), visorPulse() }
  constructor(pack, on) {
    this.pack = pack;
    this.on = on;
    this.belt = $('toolbelt');
    this.belt?.classList?.add('hud-lag');
    this.heat = $('toolHeat');
    this.ventSweet = this.heat?.querySelector?.('.vent-sweet') ?? null;
    this.ventCursor = this.heat?.querySelector?.('.vent-cursor') ?? null;
    this.shieldEl = $('shield');
    this.gauge = buildGauge(this.shieldEl);
    this.pulseEl = $('suitPulse');
    this.pulseNodes = buildPulse(this.pulseEl);
    this._beltActiveT = 0;
    this._shieldActiveT = 0;
    this._visorPulseCooldown = 0;
    this.gains = $('gains');
    this.bossEl = $('bossBar');
    this.combatStatusEl = $('combatStatusLive');
    this.dmgPops = $('dmgPops');
    this.volley = new Map();
    this._worldPool = [];
    this._worldPoolReady = false;
    this._worldVolley = new Map();
    this._worldCursor = 0;
    this.reticle = $('reticle');
    this.reticle.insertAdjacentHTML('afterbegin', `<svg class="sight" viewBox="-24 -24 48 48" aria-hidden="true">
      <g class="sight-body">
        <path class="sight-pattern"/>
        <g class="sight-lance">
          <path opacity=".4" d="${CHARGE_ARC}"/>
          <path class="sight-charge" pathLength="1" stroke-dasharray="1" d="${CHARGE_ARC}"/>
          <path d="M-3 -12l3 3 3 -3"/>
        </g>
        <path class="sight-blocked" d="M-12 5l4 -10M-8 5l4 -10M4 5l4 -10M8 5l4 -10"/>
      </g>
      <path class="hit-marker" d="M-11 -11l5 5M6 6l5 5M11 -11l-5 5M-6 6l-5 5"/>
    </svg>`);
    this.pattern = this.reticle.querySelector('.sight-pattern');
    this.charge = this.reticle.querySelector('.sight-charge');
    this.reticle.querySelector('.hit-marker').addEventListener('animationend', () => this.reticle.classList.remove('hit', 'crit'));
    this.aimEl = $('gearAim');
    this.hurtEl = $('hurt');
    this.hurtRing = $('hurtRing');
    this._hurtArcs = this.hurtRing ? [...(this.hurtRing.querySelectorAll?.('.hurt-arc') || [])] : [];
    this._hurtArcIdx = 0;
    this.grenadePill = $('grenadePill');
    this.grenadeFill = $('grenadeFill');
    this.grenadeLabel = $('grenadeLabel');
    this.actionSkillPill = $('actionSkillPill');
    this.actionSkillFill = $('actionSkillFill');
    this.actionSkillLabel = $('actionSkillLabel');
    this.riftPill = $('riftPill');
    if (this.actionSkillPill) {
      this.actionSkillPill.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        e.preventDefault();
      });
      this.actionSkillPill.addEventListener('click', () => on.actionSkill?.());
    }
    this.fire = $('fireBtn');
    this.view = null;
    this._packArgs = [$('packBody'), pack, on];
    this._loadPackView = createTerminalLoader(async () => {
      const { PackView } = await import('./packView.js');
      return new PackView(...this._packArgs);
    }, 'Field Pack');
    this._packUnavailable = false;
    this._packRenderPromise = null;
    this.aimText = document.createElement('span');
    this.aimBar = document.createElement('span');
    this.aimBar.className = 'aim-bar';
    this.aimBar.innerHTML = '<i></i>';
    this.aimBar.hidden = true;
    this.aimEl.replaceChildren(this.aimText, this.aimBar);
    // On a touch screen the vent prompt is itself a button, as there is no R.
    this.aimEl.addEventListener('pointerdown', (e) => {
      if (!this.aimEl.classList.contains('tappable')) return;
      e.preventDefault();
      on.vent?.();
    });
    this.belt.innerHTML = TOOLS.map((id) => `<button type="button" class="tool-slot" data-tool="${id}" aria-pressed="false" aria-label="${GEAR[id].name}" title="${GEAR[id].name} (${GEAR[id].tool})"><kbd class="keys-only" aria-hidden="true">${GEAR[id].tool}</kbd><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg></button>`).join('')
      + `<button type="button" class="tool-slot bag" data-tool="bag" aria-pressed="false" aria-label="Field pack" title="Field pack (B)"><kbd class="keys-only" aria-hidden="true">B</kbd><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.bag}</svg><b id="bagFill"></b></button>`;
    const activateTool = (tool) => {
      if (tool === 'bag') on.pack();
      else on.select(tool);
    };
    // Prevent primary pointer press from stealing focus from the canvas while
    // letting native click handle mouse, touch, keyboard, and AT activation once.
    this.belt.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      const b = e.target.closest?.('[data-tool]');
      if (!b || b.hidden) return;
      e.preventDefault();
    });
    this.belt.addEventListener('click', (e) => {
      const b = e.target.closest?.('[data-tool]');
      if (!b || b.hidden) return;
      activateTool(b.dataset.tool);
    });
    this.refreshWording();
    this.state = {};
  }

  refreshWording({ padPrompts = false, padProfile = 'xbox' } = {}) {
    if (!this.belt) return;
    const reword = (text) => (padPrompts ? padText(text, padProfile) : keyText(text));
    for (const b of this.belt.querySelectorAll('.tool-slot')) {
      const id = b.dataset.tool;
      const base = id === 'bag' ? 'Field pack (B)' : GEAR[id] ? `${GEAR[id].name} (${GEAR[id].tool})` : '';
      if (!base) continue;
      const next = reword(base);
      b.setAttribute?.('title', next);
      b.title = next;
    }
  }

  _announceCombat(text) {
    if (!this.combatStatusEl || !text) return;
    this.combatStatusEl.textContent = text;
  }

  cellFired(now, max) {
    this._announceCombat(`Life Cell spent. Suit shield restored to ${now} of ${max}. ${this.pack.count('cell')} remaining.`);
  }

  // Inventory changed.
  refresh() {
    const { pack } = this;
    for (const b of this.belt.querySelectorAll('.tool-slot')) if (b.dataset.tool !== 'bag') b.hidden = !pack.has(b.dataset.tool);
    $('bagFill').textContent = `${pack.slots.length}/${pack.capacity}`;
    this.anything = pack.codex.gear.size > 0 || pack.slots.length > 0;
    this.cells = pack.count('cell');
    if (!$('packModal').hidden) this.view?.draw();
  }

  _updateShield(s) {
    const el = this.shieldEl, g = this.gauge, was = this.state;
    const active = s.allowed && !s.paused;
    const dt = s.paused ? 0 : Math.max(0, s.dt ?? 0);
    if (was.suitActive !== active) {
      was.suitActive = active;
      el.hidden = !active;
      if (this.pulseEl) this.pulseEl.hidden = !active;
    }
    if (!active) return;

    const { max = 100, regen = 0, delay = 0 } = s.vitals ?? {};
    const fraction = Math.min(1, Math.max(0, s.shield));
    const full = fraction === 1;
    // No zero while alive, no rounded-up "ready" during the final tick.
    const now = full ? max : Math.min(max - 1, Math.max(fraction > 0 ? 1 : 0, Math.round(fraction * max)));
    const low = fraction < 0.35;
    const level = fraction < 0.15 ? 'CRITICAL' : low ? 'LOW' : 'SHIELD';
    const tenths = full ? 0 : Math.max(0, Math.ceil((delay - (s.sinceHit ?? delay)) * 10));
    const cells = this.cells ?? 0, spent = Boolean(s.cellSpent);
    const changed = now !== was.shield || max !== was.shieldMax;
    const rescue = cells !== was.cells || spent !== was.spent;
    const recovery = tenths !== was.tenths || regen !== was.regen || delay !== was.delay || full !== was.full;

    // Minimal mode dynamic visibility: show shield on damage, recharge, Life Cell spent, or boss combat.
    const shieldEngaged = !full || (s.sinceHit ?? Infinity) < 3.0 || spent || Boolean(s.boss);
    if (shieldEngaged) this._shieldActiveT = 1.6;
    else if (this._shieldActiveT > 0) this._shieldActiveT = Math.max(0, this._shieldActiveT - dt);
    const showDynamicShield = shieldEngaged || this._shieldActiveT > 0;
    if (was.shieldDynamic !== showDynamicShield) {
      was.shieldDynamic = showDynamicShield;
      el.classList.toggle('hud-dynamic-show', showDynamicShield);
      this.pulseEl?.classList?.toggle('hud-dynamic-show', showDynamicShield);
    }

    // Suit-pulse ECG cadence & critical-shield visor audio cue.
    if (this.pulseEl) {
      const ex = s.exertion ?? {};
      const { bpm, zone } = computeSuitPulseBpm({
        sprinting: Boolean(ex.sprinting),
        jetting: Boolean(ex.jetting),
        sliding: Boolean(ex.sliding),
        sinceHit: s.sinceHit ?? 99,
        shieldFrac: fraction,
        inCombat: Boolean(s.boss || (s.sinceHit ?? 99) < 4),
      });
      if (bpm !== was.pulseBpm) {
        was.pulseBpm = bpm;
        const period = `${(60 / bpm).toFixed(3)}s`;
        this.pulseEl.style?.setProperty?.('--pulse-period', period);
        if (this.pulseNodes?.bpm) this.pulseNodes.bpm.textContent = String(bpm);
      }
      if (zone !== was.pulseZone) {
        was.pulseZone = zone;
        this.pulseEl.classList.toggle('exertion', zone === 'exertion');
        this.pulseEl.classList.toggle('critical', zone === 'critical');
      }
      if (!showDynamicShield) {
        const dynamicPulse = bpm >= 102;
        if (was.pulseOnlyDynamic !== dynamicPulse) {
          was.pulseOnlyDynamic = dynamicPulse;
          this.pulseEl.classList.toggle('hud-dynamic-show', dynamicPulse);
        }
      } else {
        was.pulseOnlyDynamic = true;
      }
    }

    if (this._visorPulseCooldown > 0) this._visorPulseCooldown = Math.max(0, this._visorPulseCooldown - dt);
    if (level === 'CRITICAL' && (was.level !== 'CRITICAL' || this._visorPulseCooldown <= 0)) {
      this._visorPulseCooldown = 1.35;
      this.on.visorPulse?.({ critical: true, fraction });
    }

    if (!changed && !rescue && !recovery && level === was.level) return;

    if (changed) {
      const hit = now < was.shield && max === was.shieldMax;
      g.track.classList.toggle('hit', hit && !s.reducedMotion);
      if (hit && g.shards) {
        const prevFrac = Math.min(1, Math.max(0, was.shield / max));
        const nextFrac = Math.min(1, Math.max(0, now / max));
        const span = Math.max(0.04, prevFrac - nextFrac);
        g.shards.style?.setProperty?.('--drop-to', String(nextFrac));
        g.shards.style?.setProperty?.('--drop-span', String(span));
        g.track.classList.toggle('reduced-hit', Boolean(s.reducedMotion));
        g.track.classList.add('cracked');
        g.track.classList.toggle('anim-alt');
      }
      g.track.style.setProperty('--charge', now / max);
      g.value.textContent = now;
      if (max !== was.shieldMax) {
        g.max.textContent = '/' + max;
        el.setAttribute('aria-valuemax', String(max));
      }
      el.setAttribute('aria-valuenow', String(now));
    }
    if (level !== was.level) {
      g.state.textContent = level;
      el.classList.toggle('low', low);
      el.classList.toggle('critical', level === 'CRITICAL');
      el.setAttribute('aria-label', low ? 'Suit shield low' : 'Suit shield');
    }
    const rate = Math.round(regen * 10) / 10;
    if (recovery) {
      g.timer.textContent = full ? 'READY' : tenths ? `${(tenths / 10).toFixed(1)}s` : `+${rate}/s`;
      g.dial.style.setProperty('--wait', tenths ? tenths / (delay * 10) : 0);
      el.classList.toggle('waiting', tenths > 0);
    }
    if (rescue) {
      el.dataset.cells = String(cells);
      el.classList.toggle('spent', spent);
      g.cells.textContent = spent ? 'SPENT' : cells === 1 ? '1 CELL' : `${cells} CELLS`;
    }
    const status = full ? 'ready' : tenths ? `recharge in ${(tenths / 10).toFixed(1)} seconds` : `recharging ${rate} per second`;
    const reserve = cells ? `${cells} automatic Life Cell${cells === 1 ? '' : 's'}` : 'no Life Cells';
    el.setAttribute('aria-valuetext', `${now} of ${max}${low ? ', ' + level.toLowerCase() : ''}, ${status}, ${reserve}`);
    if (low && !was.lowShield) {
      const percent = now ? Math.max(1, Math.round(fraction * 100)) : 0;
      this._announceCombat(`Suit shield low (${percent}%). ${reserve}.`);
    }
    was.shield = now; was.shieldMax = max; was.lowShield = low; was.level = level;
    was.tenths = tenths; was.delay = delay; was.regen = regen; was.full = full;
    was.cells = cells; was.spent = spent;
  }

  // Every frame; touches the DOM only for what changed.
  update(s) {
    const was = this.state, set = (k, v, fn) => { if (was[k] !== v) { was[k] = v; fn(v); } };
    if (this.volley.size) this.volley.clear();
    const dt = s.paused ? 0 : Math.max(0, s.dt ?? 0);
    const nextTool = s.ready ? s.tool : null;
    const nextFrame = s.ready && s.tool === 'blaster' ? s.frame : null;
    const toolSwitched = was.tool !== undefined && (nextTool !== was.tool || nextFrame !== was.frame);
    const beltUsed = Boolean(
      s.allowed && !s.paused && (
        s.firing
        || toolSwitched
        || s.jammed
        || s.canVent
        || (s.overclock ?? 0) > 0.02
      ),
    );
    if (beltUsed) this._beltActiveT = 2.6;
    else if (this._beltActiveT > 0) this._beltActiveT = Math.max(0, this._beltActiveT - dt);
    set('beltDynamic', this._beltActiveT > 0, (v) => this.belt?.classList?.toggle('hud-dynamic-show', v));
    set('belt', this.anything && s.allowed, (v) => { this.belt.hidden = !v; });
    set('tool', nextTool, (v) => {
      for (const b of this.belt.children) {
        const active = b.dataset.tool === v;
        b.classList.toggle('on', active);
        b.setAttribute('aria-pressed', String(active));
      }
      document.body.classList.toggle('tool-drawn', Boolean(v));
    });
    const frame = s.ready && s.tool === 'blaster' ? s.frame : null;
    set('frame', frame, (f) => {
      this.reticle.classList.toggle('armed', Boolean(f));
      if (!f) { delete this.belt.dataset.frame; return; }
      this.belt.dataset.frame = f.name;
      this.belt.style.setProperty('--swatch', f.color);
      this.pattern.setAttribute('d', SIGHTS[f.id] ?? SIGHTS.rook);
      this.pattern.style.stroke = f.color;
    });
    const blocked = Boolean(frame && s.jammed);
    const lance = Boolean(frame && s.visor && !blocked);
    set('blocked', blocked, (v) => this.reticle.classList.toggle('blocked', v));
    set('charged', lance && s.lanceReady, (v) => this.reticle.classList.toggle('charged', v));
    set('charge', lance ? Math.round((s.lanceCharge ?? 1) * 32) : 0, (v) => this.charge.style.strokeDashoffset = 1 - v / 32);
    set('recoil', frame && !s.visor ? Math.round((s.recoil ?? 0) * 8) : 0, (v) => this.pattern.style.setProperty('--spread', 1 + v * 0.04));
    const heat = s.ready && s.tool !== 'grapple' && s.heat > 0.01 ? Math.round(s.heat * 50) / 50 : 0;
    const oc = s.allowed && !s.paused && s.overclock > 0.01 ? Math.round(s.overclock * 50) / 50 : 0;
    const venting = Boolean(s.ready && s.vent?.active);
    const ventSweet = Boolean(venting && s.vent.inSweetSpot && !s.vent.missed);
    const ventMissed = Boolean(venting && s.vent.missed);
    const ventCursor = venting ? Math.round((s.vent.progress ?? 0) * 100) : -1;
    set('heatVis', Boolean(heat || oc || venting), (v) => { this.heat.hidden = !v; });
    set('heatFill', heat || oc, (v) => { this.heat.firstElementChild.style.transform = `scaleX(${v})`; });
    set('jam', s.jammed, (v) => this.heat.classList.toggle('jammed', v));
    set('sweet', Boolean(s.sweet), (v) => this.heat.classList.toggle('sweet', v));
    set('canVent', Boolean(s.canVent), (v) => this.heat.classList.toggle('can-vent', v));
    set('overclock', Boolean(oc), (v) => this.heat.classList.toggle('overclock', v));
    set('venting', venting, (v) => {
      this.heat.classList.toggle('venting', v);
      if (this.ventSweet) this.ventSweet.hidden = !v;
      if (this.ventCursor) this.ventCursor.hidden = !v;
    });
    set('ventSweet', ventSweet, (v) => this.heat.classList.toggle('in-sweet', v));
    set('ventMissed', ventMissed, (v) => this.heat.classList.toggle('vent-missed', v));
    set('ventCursor', ventCursor, (v) => {
      if (this.ventCursor && v >= 0) this.ventCursor.style.left = `${v}%`;
    });
    if (this.grenadePill) {
      const showFrag = Boolean(s.allowed && !s.paused && this.pack.has('blaster'));
      set('fragShow', showFrag, (v) => { this.grenadePill.hidden = !v; });
      if (showFrag) {
        const gPct = Math.round((s.grenadePct ?? 1) * 50) / 50;
        const gReady = Boolean(s.grenadeReady ?? true);
        const gEl = s.grenadeElement || 'solar';
        const gLabel = s.grenadeName || `${gEl.toUpperCase()} FRAG`;
        set('fragPct', gPct, (v) => { if (this.grenadeFill) this.grenadeFill.style.transform = `scaleX(${v})`; });
        set('fragReady', gReady, (v) => this.grenadePill.classList.toggle('ready', v));
        set('fragEl', gEl, (v) => { this.grenadePill.dataset.element = v; });
        set('fragLabel', gLabel, (v) => { if (this.grenadeLabel) this.grenadeLabel.textContent = v; });
      }
    }
    if (this.actionSkillPill) {
      const sk = s.actionSkill;
      const showSk = Boolean(s.allowed && !s.paused && sk);
      set('skShow', showSk, (v) => { this.actionSkillPill.hidden = !v; });
      if (showSk) {
        const pct = Math.round((sk.ratio ?? 0) * 50) / 50;
        const ready = Boolean(sk.ready);
        const active = Boolean(sk.active);
        const id = sk.id || 'supernova';
        const label = active
          ? `${sk.shortName} · ACTIVE`
          : ready
            ? `${sk.shortName} · READY [7]`
            : `${sk.shortName} · ${Math.floor((sk.ratio ?? 0) * 100)}%`;
        set('skPct', pct, (v) => { if (this.actionSkillFill) this.actionSkillFill.style.transform = `scaleX(${v})`; });
        set('skReady', ready, (v) => this.actionSkillPill.classList.toggle('ready', v));
        set('skActive', active, (v) => this.actionSkillPill.classList.toggle('active', v));
        set('skId', id, (v) => { this.actionSkillPill.dataset.skill = v; });
        set('skLabel', label, (v) => { if (this.actionSkillLabel) this.actionSkillLabel.textContent = v; });
      }
    }
    if (this.riftPill) {
      const rf = s.phaseRift;
      const rail = s.skyRail;
      const showRf = Boolean(s.allowed && !s.paused && (rail?.active || rf));
      set('rfShow', showRf, (v) => { this.riftPill.hidden = !v; });
      if (showRf) {
        const isRes = Boolean(rail?.active || (rf?.resonance && !rf?.trial));
        const rfText = rail?.active
          ? `SKY-RAIL · ${rail.lineName} · ${rail.speed} m/s · SPACE LAUNCH`
          : rf.trial
            ? `PHASE RIFT · ${rf.collected}/${rf.total} · ${rf.ttl.toFixed(1)}s`
            : `PHASE RESONANCE · ${Math.ceil(rf.resonance)}s`;
        set('rfRes', isRes, (v) => this.riftPill.classList.toggle('resonance', v));
        set('rfText', rfText, (v) => { this.riftPill.textContent = v; });
      }
    }
    this._updateShield(s);
    const a = s.aim;
    const vs = s.visorScan;
    let text = '', color = '', bar = null, ventPrompt = false;
    if (vs?.spec && !a?.raider && !a?.barrel && (!vs.scanned || s.tool !== 'blaster' || !a?.warden)) {
      const pct = Math.round((vs.progress ?? 0) * 100);
      const dist = `${Math.round(vs.dist ?? 0)}m`;
      text = vs.scanned
        ? `✓ ${vs.spec.title} · ${vs.spec.stats} · ${dist}`
        : `SCANNING ${vs.spec.title} · ${pct}% · ${dist}`;
      color = vs.scanned ? '#7fffe0' : '#8ef4ff';
      bar = Math.max(0.02, Math.min(1, vs.progress ?? 0));
    } else if (a?.barrel) {
      text = isTouch ? `BARREL · ${a.blast}m BLAST` : `PLASMA BARREL · ${a.blast}m BLAST · ${a.dist}m`;
      color = '#ffc864';
    } else if (a?.warden || a?.raider) {
      const dist = a.dist != null ? ` · ${a.dist}m` : '';
      const statuses = [];
      if (a.hijacked) statuses.push('HIJACKED');
      if (a.aegisDown) statuses.push('AEGIS DOWN');
      if (a.primed) statuses.push('⚡ PRIMED');
      if (a.cryo) statuses.push('CHILL');
      if (a.burn) statuses.push('SCORCH');
      if (a.voided) statuses.push('VOID');
      if (a.vuln) statuses.push('VULN');
      const statusTag = statuses.length ? ` · ${statuses.join(' · ')}` : '';
      const visorTag = blocked ? ' · OVERHEAT' : lance && s.lanceReady ? ' · LANCE READY' : '';
      const label = a.raider
        ? a.name + (a.stagger ? ' · STUNNED' : a.core ? ' · CORE' : '')
        : a.charging ? 'CHARGING' : (a.name || 'WARDEN');
      text = `${label} · ${a.hp}/${a.maxHp}${dist}${statusTag}${visorTag}`;
      color = a.hijacked ? '#f29eff' : (a.primed || a.stagger || a.cryo) ? '#7ef6ff' : (a.charging || a.core || a.aegisDown) ? '#ffe07a' : a.boss ? '#ffd97a' : a.state === 'hostile' ? '#ff6a5a' : a.state === 'wary' ? '#ffc864' : '#8ef4ff';
      bar = Math.max(0, Math.min(1, a.hp / a.maxHp));
      if (a.raider && isTouch) {
        // The health bar and the dedicated vent button remain visible.
        // Keep this callout inside the narrow gap between thumb controls.
        text = blocked ? 'OVERHEAT · VENT' : label;
        ventPrompt = blocked && s.canVent;
      }
    } else if (blocked) {
      text = 'OVERHEAT · VENT';
      ventPrompt = s.canVent;
      color = '#ff9480';
    } else if (s.canVent && !a?.deposit) {
      text = isTouch ? 'VENT READY' : 'THERMAL VENT READY · OVERCLOCK';
      ventPrompt = true;
      color = '#7ef6ff';
    } else if (s.allowed && !s.paused && s.overclock > 0.02 && !a?.deposit) {
      const pct = s.overclockPct ?? 40;
      const secs = s.overclockSec ?? (s.overclock * 3.5);
      text = `OVERCLOCK +${pct}% · ${secs.toFixed(1)}s`;
      color = '#7ef6ff';
    } else if (a?.deposit) {
      const dist = s.visor && a.dist != null ? ` · ${a.dist}m` : '';
      text = `${ITEMS[a.item].name} · ${a.deposit.left}${a.hot ? ' · HOT' : ''}${dist}`;
      color = a.hot ? '#ffd466' : ITEMS[a.item].color;
      bar = Math.max(0, Math.min(1, a.share ?? 1));
    } else if (a?.reach && a.dist != null) {
      text = `GRAPPLE · ${a.dist} m`;
      color = '#f5d27a';
    } else if (lance) {
      text = s.lanceReady ? 'PLASMA LANCE · READY' : 'PLASMA LANCE · CHARGING';
      color = s.lanceReady ? '#ffe07a' : '#8ef4ff';
    }
    set('visor', Boolean(s.visor), (v) => this.reticle.classList.toggle('visor-active', v));
    set('ventTap', isTouch && Boolean(ventPrompt), (v) => this.aimEl.classList.toggle('tappable', v));
    const aimKey = `${text}|${color}|${bar === null ? '' : Math.round(bar * 50)}`;
    set('aim', aimKey, () => {
      this.aimEl.hidden = !text;
      if (!text) { this.aimText.textContent = ''; this.aimBar.hidden = true; return; }
      this.aimText.textContent = text;
      this.aimEl.style.color = color;
      this.aimBar.hidden = bar === null;
      if (bar !== null) this.aimBar.firstElementChild.style.transform = `scaleX(${bar})`;
    });
    set('reach', a?.reach ?? null, (v) => { this.reticle.classList.toggle('in-reach', v === true); this.reticle.classList.toggle('no-reach', v === false); });
    const boss = s.boss;
    const bossTitle = boss ? (boss.title || (boss.name ? `${boss.name}${boss.kneeling ? ' · CORE EXPOSED!' : Number.isInteger(boss.ventsAlive) ? ` · VENTS ${boss.ventsAlive}/2` : ''}` : (BOSS_TITLES[boss.phase || 0] || BOSS_TITLES[0]))) : '';
    const bossLabel = boss ? (boss.label || boss.name || BOSS_LABELS[boss.phase || 0] || BOSS_LABELS[0]) : '';
    const bossHp = boss ? Math.max(0, Math.ceil(boss.hp)) : 0;
    const bossMaxHp = boss ? Math.max(1, Math.ceil(boss.maxHp || 1)) : 1;
    const bossSub = boss?.hpText || `${bossHp} / ${bossMaxHp}`;
    const bossHostile = Boolean(boss && (boss.hostile ?? boss.engaged ?? boss.site?.hostile));
    const bossKey = boss ? `${bossTitle}|${bossHp}/${bossMaxHp}|${bossSub}|${bossHostile ? 1 : 0}` : '';
    set('boss', bossKey, () => {
      if (!this.bossEl) return;
      this.bossEl.hidden = !boss;
      if (!boss) return;
      const pct = Math.max(0, Math.min(1, boss.hp / bossMaxHp));
      this.bossEl.querySelector('.boss-fill').style.transform = `scaleX(${pct})`;
      this.bossEl.querySelector('.boss-hp').textContent = bossSub;
      this.bossEl.querySelector('.boss-head span').textContent = bossTitle;
      this.bossEl.classList.toggle('hostile', bossHostile);
      this.bossEl.setAttribute('aria-valuemin', '0');
      this.bossEl.setAttribute('aria-valuemax', String(bossMaxHp));
      this.bossEl.setAttribute('aria-valuenow', String(bossHp));
      this.bossEl.setAttribute('aria-valuetext', `${bossHp} of ${bossMaxHp}`);
      this.bossEl.setAttribute('aria-label', `${bossLabel} health`);
    });
    set('bossPhase', boss ? `${bossLabel}|${boss.phase || 0}` : '', (phaseKey) => {
      if (!phaseKey) return;
      const phase = Number(boss?.phase) || 0;
      this._announceCombat(phase === 0 ? `Boss encounter: ${bossLabel}` : `Boss phase change: ${bossLabel}`);
    });
    set('execReady', Boolean(s.allowed && !s.paused && s.executionReady), (on) => {
      this.reticle?.classList?.toggle('exec-ready', on);
      if (this.aimEl && on && !s.aim) {
        this.aimEl.textContent = 'EXECUTE [X]';
        this.aimEl.dataset.tone = 'exec';
        this.aimEl.hidden = false;
      } else if (this.aimEl && !on && this.aimEl.dataset.tone === 'exec') {
        delete this.aimEl.dataset.tone;
        this.aimEl.hidden = true;
      }
    });
    this._stepWorldPops(s.paused ? 0 : (s.dt ?? 0));
  }

  _acquireWorldSlot() {
    this._worldPool ??= [];
    this._worldVolley ??= new Map();
    this._worldCursor ??= 0;
    const free = this._worldPool.find((s) => !s.active);
    if (free) return free;
    if (this._worldPool.length < 16) {
      if (typeof document === 'undefined') return null;
      const host = document.getElementById('app') || document.body;
      if (!host || typeof document.createElement !== 'function') return null;
      const el = document.createElement('span');
      el.className = 'dmg-pop world-pop';
      el.hidden = true;
      host.append(el);
      const slot = { el, age: 0, dur: 0.7, x: 0, y: 0, damage: 0, active: false };
      this._worldPool.push(slot);
      return slot;
    }
    return this._worldPool[this._worldCursor++ % this._worldPool.length];
  }

  _stepWorldPops(dt) {
    if (this._worldVolley?.size) this._worldVolley.clear();
    if (!this._worldPool?.length || dt <= 0) return;
    for (let i = 0; i < this._worldPool.length; i++) {
      const slot = this._worldPool[i];
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= slot.dur) {
        slot.active = false;
        slot.el.hidden = true;
      } else {
        const u = slot.age / slot.dur;
        const lift = u * 44;
        const sc = u < 0.18 ? 1.24 - u * 0.6 : 1.13 - u * 0.28;
        slot.el.style.opacity = String(Math.max(0, 1 - u * u));
        slot.el.style.transform = `translate3d(${slot.x.toFixed(1)}px, ${(slot.y - lift).toFixed(1)}px, 0) translate(-50%, -50%) scale(${sc.toFixed(2)})`;
      }
    }
  }

  // Sum pellets landing on the same tick. Keep criticals, arcs, and elemental
  // pops distinct. When worldPos & camera are supplied, project onto a lazy-capped
  // 16-span GPU-composited pool stepped on the game clock (zero GC/layout thrash).
  damagePop(amount, { crit = false, arc = false, element = null, worldPos = null, camera = null, target = null } = {}) {
    if (!this.dmgPops) return;
    if (worldPos && camera && typeof window !== 'undefined' && typeof document !== 'undefined') {
      const p = worldPos.clone().project(camera);
      if (p.z < 1 && p.z > -1) {
        this._worldVolley ??= new Map();
        const sx = (p.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-p.y * 0.5 + 0.5) * window.innerHeight;
        const type = arc ? 'arc' : crit ? 'crit' : 'hit';
        const key = `${target?.id || `${Math.round(sx / 48)}:${Math.round(sy / 48)}`}|${type}|${element || ''}`;
        let slot = this._worldVolley.get(key);
        if (!slot) {
          slot = this._acquireWorldSlot();
          if (!slot) return;
          const jx = ((this._worldCursor % 5) - 2) * 7;
          const jy = (((this._worldCursor * 3) % 5) - 2) * 5;
          slot.x = sx + jx;
          slot.y = sy + jy;
          slot.age = 0;
          slot.dur = 0.68;
          slot.damage = 0;
          slot.active = true;
          const elCls = element ? ` el-${element}` : '';
          slot.el.className = `dmg-pop world-pop ${type}${elCls}`;
          slot.el.style.opacity = '1';
          slot.el.style.transform = `translate3d(${slot.x.toFixed(1)}px, ${slot.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(1.22)`;
          slot.el.hidden = false;
          this._worldVolley.set(key, slot);
        }
        slot.damage += amount;
        slot.el.textContent = arc ? `⚡${slot.damage}` : crit ? `${slot.damage}!` : element === 'solar' ? `🔥${slot.damage}` : element === 'cryo' ? `❄${slot.damage}` : element === 'void' ? `✦${slot.damage}` : String(slot.damage);
        return;
      }
    }
    const type = arc ? 'arc' : crit ? 'crit' : 'hit';
    let row = this.volley.get(type);
    if (!row) {
      row = document.createElement('span');
      row.className = `dmg-pop ${type}${element ? ` el-${element}` : ''}`;
      row.damage = 0;
      this.volley.set(type, row);
      this.dmgPops.append(row);
      if (this.dmgPops.children.length > 3) this.dmgPops.firstElementChild.remove();
      setTimeout(() => row.remove(), 620);
    }
    row.damage += amount;
    row.textContent = arc ? `⚡${row.damage}` : crit ? `${row.damage}!` : String(row.damage);
  }

  // "+5 Ferrite", adding up while the same thing keeps coming.
  gain(item, n) {
    let row = this.gains.querySelector(`[data-item="${item}"]`);
    if (!row) {
      row = document.createElement('div');
      row.dataset.item = item;
      row.n = 0;
      row.style.color = ITEMS[item].color;
      row.innerHTML = itemArt(item) + '<span></span>';
      this.gains.append(row);
    }
    row.n += n;
    row.lastElementChild.textContent = `+${row.n} ${ITEMS[item].name}`;
    clearTimeout(row.timer);
    row.timer = setTimeout(() => row.remove(), 2600);
  }

  hitMark(crit = false, kill = false) {
    const el = this.reticle;
    el.classList.remove(crit ? 'hit' : 'crit');
    el.classList.add(crit ? 'crit' : 'hit');
    el.classList.toggle('kill', Boolean(kill));
    el.classList.toggle('anim-alt');
  }
  hurt() { this._pulse(this.hurtEl, 'on'); }

  // Project an attacker's 3D world position onto camera azimuth and pulse a
  // crisp directional threat chevron around the reticle alongside hurt().
  hurtFrom(worldPos, camera) {
    this.hurt();
    if (!worldPos || !camera || !this._hurtArcs.length) return;
    const dx = worldPos.x - camera.position.x;
    const dz = worldPos.z - camera.position.z;
    if (dx * dx + dz * dz < 1e-4) return;
    const m = camera.matrixWorld?.elements;
    if (!m) return;
    // Camera right = (+m[0], +m[2]), camera forward = (-m[8], -m[10]) on XZ plane
    const fwdDot = dx * -m[8] + dz * -m[10];
    const rightDot = dx * m[0] + dz * m[2];
    const deg = (Math.atan2(rightDot, fwdDot) * 180) / Math.PI;
    const arc = this._hurtArcs[this._hurtArcIdx++ % this._hurtArcs.length];
    arc.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    this._pulse(arc, 'on');
  }
  _pulse(el, cls) {
    if (!el) return;
    el.classList.add(cls);
    el.classList.toggle('anim-alt');
  }

  frameGain(frame) {
    const row = document.createElement('div');
    row.className = 'kit-found';
    row.style.setProperty('--swatch', frame.color);
    row.innerHTML = `${frameArt(frame.id)}<span><b>${frame.name}</b> ${frame.type}<small>Field Pack · Armory</small></span>`;
    this.gains.prepend(row);
    setTimeout(() => row.remove(), 4600);
  }

  showPackNotice(text, tone = 'warn') {
    this.view?.showNotice?.(text, tone);
  }

  clearPackUndo() {
    this.view?.clearUndo?.();
  }

  promptDeployReplace(kind, opts) {
    return this.view?.promptDeployReplace?.(kind, opts) ?? false;
  }

  preload() {
    if (this._packUnavailable) return Promise.resolve(null);
    if (this.view) return Promise.resolve(this.view);
    return this._loadPackView().then((view) => {
      if (view) this.view = view;
      else this._packUnavailable = true;
      return view;
    });
  }

  render() {
    const body = this._packArgs[0];
    const unavailable = 'Field Pack unavailable. Reload Vibes to try again.';
    const fail = (err) => {
      if (!this._packUnavailable && err) console.warn('Field Pack render unavailable:', err);
      this._packUnavailable = true;
      this.view = null;
      renderOptionalStatus(body, unavailable);
    };
    const open = () => {
      try { this.view.open(); }
      catch (err) { fail(err); }
    };
    if (this._packUnavailable) { renderOptionalStatus(body, unavailable); return; }
    if (this.view) { open(); return; }
    renderOptionalStatus(body, 'Loading Field Pack…');
    if (this._packRenderPromise) return this._packRenderPromise;
    this._packRenderPromise = this.preload().then((view) => {
      if ($('packModal')?.hidden !== false) return;
      if (view) open();
      else fail();
    }).finally(() => { this._packRenderPromise = null; });
    return this._packRenderPromise;
  }
}

const ICONS = {
  multitool: '<path d="M4 9h9v5H4zM6 14v5h3v-5M13 10.5h3M13 12.5h3M18 11.5l4-3M18 11.5h4M18 11.5l4 3"/>',
  blaster: '<path d="M2 8h17v5h-8l-1.5 6H5l1.5-6H2zM19 9.5h3v2h-3M8 8V5.5h5V8"/>',
  grapple: '<path d="M12 21v-9M12 12c-5 0-7-3-7-7M12 12c5 0 7-3 7-7M12 12V3M3 7l2-3 2 3M17 7l2-3 2 3"/>',
  bag: '<path d="M6 8h12v12H6zM9 8V5.5a3 3 0 0 1 6 0V8M9 13h6v3H9z"/>',
};
