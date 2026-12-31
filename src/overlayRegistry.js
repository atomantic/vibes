// Declarative overlay registry shared by UI keyboard handling, focus trapping,
// and gamepad navigation. Centralizes overlay metadata (root element, initial
// focus resolver, close callback, gamepad traversal selector, close-button tail
// ordering, and shortcut guard rules) so dialogs cannot drift.
import { FOCUSABLE } from './focusTrap.js';
import { focusables } from './focusNav.js';

export const CLOSE_BTN = '.modal-close-btn, .hub-close-btn';

export const MODAL_CLOSE_GLYPHS = [
  'hubCloseGlyph',
  'codexCloseGlyph',
  'synthCloseGlyph',
  'mapCloseGlyph',
  'helpCloseGlyph',
  'finaleCloseGlyph',
  'packCloseGlyph',
  'titleCloseGlyph',
  'pauseCloseGlyph',
];

const HUB_PASSTHROUGH_KEYS = new Set([
  'KeyU', 'KeyI', 'KeyY', 'KeyN',
  'Digit1', 'Digit2', 'Digit3', 'Digit4',
]);

// Declarative specifications in keyboard priority order.
export const OVERLAY_SPECS = {
  synthModal: {
    id: 'synthModal',
    selector: '.synth-actions button, #synthClose',
    closeBtn: CLOSE_BTN,
    initialFocus: () => null,
    isCloseKey: (e) => e.code === 'KeyH' && !e.repeat,
    allowShortcut: () => false,
  },
  finaleModal: {
    id: 'finaleModal',
    selector: FOCUSABLE,
    closeBtn: CLOSE_BTN,
    initialFocus: () => null,
    isCloseKey: () => false,
    allowShortcut: () => false,
  },
  mapModal: {
    id: 'mapModal',
    selector: '#mapCanvas, #galaxyCanvas, button',
    closeBtn: CLOSE_BTN,
    initialFocus: (root) => root?.querySelector?.('.map-pane:not([hidden]) canvas') ?? null,
    isCloseKey: () => false,
    allowShortcut: () => false,
  },
  packModal: {
    id: 'packModal',
    selector: FOCUSABLE,
    closeBtn: CLOSE_BTN,
    initialFocus: (root) => root?.querySelector?.('[data-pack-tab][aria-selected="true"]') ?? null,
    isCloseKey: (e) => e.code === 'KeyB' && !e.repeat,
    allowShortcut: () => false,
  },
  helpModal: {
    id: 'helpModal',
    selector: FOCUSABLE,
    closeBtn: CLOSE_BTN,
    initialFocus: () => null,
    isCloseKey: (e) => (e.code === 'Slash' || e.key === '?' || e.code === 'F1') && !e.repeat,
    allowShortcut: () => false,
  },
  panel: {
    id: 'panel',
    selector: FOCUSABLE,
    closeBtn: CLOSE_BTN,
    initialFocus: (root) => root?.querySelector?.('.hub-tab.active') ?? null,
    isCloseKey: () => false,
    allowShortcut: (e) => {
      const target = e.target;
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (target?.id === 'galaxyCanvas' || active?.id === 'galaxyCanvas') return false;
      return HUB_PASSTHROUGH_KEYS.has(e.code);
    },
  },
  codexModal: {
    id: 'codexModal',
    selector: FOCUSABLE,
    closeBtn: CLOSE_BTN,
    initialFocus: () => null,
    isCloseKey: (e) => e.code === 'KeyK' && !e.repeat,
    allowShortcut: () => false,
  },
};

export const OVERLAY_ORDER = Object.keys(OVERLAY_SPECS);

function getOverlaySpec(id) {
  return OVERLAY_SPECS[id] ?? {
    id,
    selector: FOCUSABLE,
    closeBtn: CLOSE_BTN,
    initialFocus: () => null,
    isCloseKey: () => false,
    allowShortcut: () => false,
  };
}

export function getOverlayFocusables(root, id = root?.id) {
  if (!root) return [];
  const spec = getOverlaySpec(id);
  return focusables(root, spec.selector || FOCUSABLE, spec.closeBtn ?? CLOSE_BTN);
}

export function createOverlayRegistry(entries = []) {
  const byId = new Map();
  const ordered = [];

  const register = (entry) => {
    const base = getOverlaySpec(entry.id);
    const merged = { ...base, ...entry };
    const existingIdx = ordered.findIndex((o) => o.id === merged.id);
    if (existingIdx >= 0) ordered[existingIdx] = merged;
    else ordered.push(merged);
    byId.set(merged.id, merged);
    return merged;
  };

  for (const entry of entries) register(entry);

  const list = () => ordered.slice();
  const get = (idOrEl) => {
    if (typeof idOrEl === 'string') return byId.get(idOrEl) ?? null;
    if (!idOrEl) return null;
    return ordered.find((o) => o.root === idOrEl) ?? (idOrEl.id ? byId.get(idOrEl.id) ?? null : null);
  };
  const isOpen = (entry) => Boolean(entry?.root && !entry.root.hidden);
  const active = () => ordered.find(isOpen) ?? null;
  const hasOpen = () => ordered.some(isOpen);

  const resolveInitialFocus = (idOrEl, override) => {
    if (override !== undefined) return override;
    const entry = get(idOrEl);
    if (!entry?.initialFocus) return undefined;
    return entry.initialFocus(entry.root) ?? undefined;
  };

  // Handles keydown for whichever registered overlay is currently open.
  // Returns true when the event was handled or guarded (caller should return),
  // false when no overlay is open or the active overlay explicitly allows
  // the shortcut to pass through.
  const handleKeydown = (e) => {
    const current = active();
    if (!current) return false;
    if (e.code === 'Escape' || current.isCloseKey?.(e)) {
      e.preventDefault?.();
      current.close?.();
      return true;
    }
    if (current.onKeydown?.(e)) return true;
    if (current.allowShortcut?.(e, current.root)) return false;
    return true;
  };

  const closeAll = () => {
    for (const entry of ordered) {
      if (isOpen(entry)) entry.close?.();
    }
  };

  return {
    register,
    get,
    list,
    active,
    hasOpen,
    resolveInitialFocus,
    handleKeydown,
    closeAll,
  };
}
