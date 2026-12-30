// DOM focus helpers shared by gamepad menu/modal navigation and the Sky Run
// card picker: which controls can take focus, stepping and directional moves,
// and D-pad edits to sliders and dropdowns.

import { FOCUSABLE, isVisible } from './focusTrap.js';

export { FOCUSABLE, isVisible };

// :disabled covers a disabled ancestor <fieldset>; isVisible catches hidden,
// inert, display:none, and visibility:hidden elements.
const shown = (el) => !el.disabled && !el.matches?.(':disabled') && isVisible(el);

const matchesAny = (el, selector) => selector.split(',').some((part) => el.matches?.(part.trim()));

// Visible, enabled controls under root in document order; `last` matches the
// ones to move to the end (a header ✕ should not be the first stop).
export function focusables(root, selector = FOCUSABLE, last = null) {
  const items = [...root.querySelectorAll(selector)].filter(shown);
  if (!last) return items;
  const tail = items.filter((el) => matchesAny(el, last));
  return [...items.filter((el) => !tail.includes(el)), ...tail];
}

const focusOn = (el) => {
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: 'nearest' });
  return el;
};

// One step through items, wrapping; from outside the list, start at an end.
export function stepFocus(items, dir) {
  if (!items.length) return null;
  const idx = items.indexOf(document.activeElement);
  return focusOn(items[idx < 0 ? (dir > 0 ? 0 : items.length - 1) : (idx + dir + items.length) % items.length]);
}

// The nearest item on screen from `from` in direction [ux, uy], favouring
// ones in line with it; null when nothing lies that way.
export function nearestInDirection(items, from, [ux, uy]) {
  const a = from.getBoundingClientRect();
  let best = null, bestScore = Infinity;
  for (const b of items) {
    if (b === from) continue;
    const r = b.getBoundingClientRect();
    const dx = (r.left + r.right - a.left - a.right) / 2, dy = (r.top + r.bottom - a.top - a.bottom) / 2;
    const along = dx * ux + dy * uy, across = Math.abs(dx * uy) + Math.abs(dy * ux);
    if (along < 4) continue;
    const score = along + across * 2.5;
    if (score < bestScore) { best = b; bestScore = score; }
  }
  return best;
}

// Move focus toward [dx, dy] on screen, or step through the list when focus
// is outside it or nothing lies that way.
export function moveFocus(items, dx, dy) {
  const from = document.activeElement;
  const best = items.includes(from) && from.getBoundingClientRect ? nearestInDirection(items, from, [dx, dy]) : null;
  return best ? focusOn(best) : stepFocus(items, dx + dy < 0 ? -1 : 1);
}

// D-pad left/right on a slider or dropdown changes its value the way arrow
// keys do, firing the input/change events the settings listen for. False when
// el is neither.
export function adjustControl(el, dir) {
  if (el.tagName === 'SELECT') {
    // skip disabled options (and ones in a disabled <optgroup>), as arrow keys do
    const opts = [...el.options];
    const n = opts.length;
    if (!n) return false;
    const usable = (o) => !o.disabled && !o.parentElement?.disabled;
    // with nothing selected, start just outside the end we are moving from
    let i = el.selectedIndex < 0 ? (dir > 0 ? -1 : n) : el.selectedIndex;
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      if (usable(opts[i])) break;
    }
    if (i === el.selectedIndex || !usable(opts[i])) return true;
    el.selectedIndex = i;
  } else if (el.tagName === 'INPUT' && el.type === 'range') {
    const min = Number(el.min || 0), max = Number(el.max || 100);
    // native default step is 1; step="any" has none, so move a twentieth
    const step = el.step === 'any' ? (max - min) / 20 : Number(el.step) || 1;
    const before = el.value;
    el.value = String(Math.min(max, Math.max(min, Number(el.value) + dir * step)));
    if (el.value === before) return true;
  } else return false;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

// A on a focused control: dropdowns cycle forward, everything else clicks
// (which also toggles checkboxes and <details> summaries).
export function activateControl(el) {
  if (el.tagName === 'SELECT') adjustControl(el, 1);
  else el.click();
}
