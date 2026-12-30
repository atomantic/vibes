// Keyboard focus management for modal overlays (role="dialog", aria-modal).
// trapFocus() records where focus was, moves it into the overlay and keeps
// Tab / Shift+Tab cycling inside it; releaseFocus() hands focus back. Open
// overlays stack, so the most recently opened one owns Tab.

export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

export function isVisible(el) {
  if (!el || el.isConnected === false) return false;
  if (el.hidden || el.closest?.('[hidden]') || el.closest?.('[inert]')) return false;
  if (el.checkVisibility) return el.checkVisibility({ visibilityProperty: true });
  if (el.getClientRects) return el.getClientRects().length > 0;
  return el.offsetParent !== null;
}

// The overlay's tabbable elements in document order. Roving-tabindex widgets
// (tablists) keep their inactive members at tabindex -1, so those stay out.
export function focusableIn(root) {
  return [...root.querySelectorAll(FOCUSABLE)]
    .filter((el) => el.tabIndex >= 0 && !el.matches?.(':disabled') && !el.disabled && isVisible(el));
}

// Arrow keys, Home and End move focus and activate tabs in a WAI-ARIA tablist.
// If activate(tab) redraws the tablist and returns the replacement tab element,
// focus moves to that replacement instead of the detached node.
export function bindTabs(strip, selector, activate) {
  if (!strip) return;
  const tabs = [...strip.querySelectorAll(selector)];
  for (const tab of tabs) tab.addEventListener('click', () => {
    const target = activate(tab);
    if (target && target.isConnected !== false && document.activeElement !== target) {
      target.focus({ preventScroll: true });
    }
  });
  strip.addEventListener('keydown', (e) => {
    const index = tabs.indexOf(e.target);
    if (index < 0) return;
    let next;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    const target = activate(tabs[next]);
    (target && target.isConnected !== false ? target : tabs[next])?.focus();
  });
}

function keyboardFocused(el) {
  try { return el.matches(':focus-visible'); } catch { return false; }
}

// Runs a redraw of part of a panel that may delete or disable the focused
// control (innerHTML), which would drop focus to <body>. Focus goes to the same
// control, matched by id or its first data-* attribute, else to the first
// tabbable element in the nearest surviving container, up to the dialog.
// Does nothing when focus is outside root.
export function keepFocus(root, render) {
  const el = document.activeElement;
  if (!root?.contains(el)) return render();
  const name = el.id ? 'id' : [...el.attributes].find((a) => a.name.startsWith('data-'))?.name;
  const value = name && el.getAttribute(name);
  const panel = root.closest('[role="dialog"]') ?? root;
  const containers = [];
  for (let c = el.parentElement; c && panel.contains(c); c = c.parentElement) containers.push(c);
  // Carried over so a mouse click does not gain a focus ring.
  const focusVisible = keyboardFocused(el);
  const result = render();
  const now = document.activeElement;
  if (now && now !== document.body && now !== el) return result; // the redraw moved focus itself
  const usable = (n) => !n.matches(':disabled') && isVisible(n);
  if (now === el && usable(el)) return result;
  let next = name && [...root.querySelectorAll(`[${name}]`)].find((n) => n.getAttribute(name) === value && usable(n));
  for (let i = 0; !next && i < containers.length; i++) {
    if (containers[i].isConnected) next = focusableIn(containers[i])[0];
  }
  focusEl(next, { focusVisible });
  return result;
}

const traps = []; // { root, returnTo }
let lastInputWasKeyboard = false;

function clearQuietFocus() {
  for (const { root } of traps) delete root.dataset.focusQuiet;
}

function focusEl(el, { focusVisible } = {}) {
  if (!el) return;
  if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus(focusVisible === undefined ? { preventScroll: true } : { preventScroll: true, focusVisible });
}

// The innermost overlay still on screen; entries whose overlay was hidden
// without releaseFocus() are dropped here.
function activeTrap() {
  while (traps.length) {
    const top = traps[traps.length - 1];
    if (isVisible(top.root)) return top;
    traps.pop();
  }
  return null;
}

function onPointerDown(e) {
  if (!e.isTrusted) return;
  lastInputWasKeyboard = false;
}

function onKeydown(e) {
  if (e.isTrusted) {
    lastInputWasKeyboard = true;
    clearQuietFocus();
  }
  // Synthetic key events (gamepad.js) never move focus, so leave them alone.
  if (e.key !== 'Tab' || !e.isTrusted || e.altKey || e.ctrlKey || e.metaKey) return;
  const trap = activeTrap();
  if (!trap) return;
  e.preventDefault();
  const items = focusableIn(trap.root);
  if (!items.length) { focusEl(trap.root); return; }
  const idx = items.indexOf(document.activeElement);
  const dir = e.shiftKey ? -1 : 1;
  const next = idx < 0 ? (dir > 0 ? 0 : items.length - 1) : (idx + dir + items.length) % items.length;
  items[next].focus(); // scrolls a control below the fold of a long overlay into view
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('keydown', onKeydown, true);
}

// initial: the element to focus (default: the overlay's first tabbable
// element, else the overlay itself); pass false to leave focus where it is.
// returnTo: where releaseFocus() sends focus (default: the element focused
// now, if the keyboard focused it).
export function trapFocus(root, { initial, returnTo } = {}) {
  if (!root) return;
  const active = document.activeElement;
  const padActive = Boolean(document.body?.classList.contains('pad-active'));
  const viaKeyboard = lastInputWasKeyboard || padActive || Boolean(active && active !== document.body && keyboardFocused(active));
  const existing = traps.findIndex((t) => t.root === root);
  let saved = returnTo;
  if (existing >= 0) {
    saved ??= traps[existing].returnTo;
    traps.splice(existing, 1);
  } else if (saved === undefined) {
    // Only a keyboard-focused trigger is worth returning to. A HUD button the
    // mouse clicked would otherwise keep focus after the overlay closes and
    // swallow Space / Enter meant for the world (util.js keyBlockedByTarget).
    saved = active && active !== document.body && !root.contains(active) && keyboardFocused(active) ? active : null;
  }
  traps.push({ root, returnTo: saved });
  if (viaKeyboard) delete root.dataset.focusQuiet;
  else root.dataset.focusQuiet = '';
  if (initial === false) return;
  focusEl(initial || focusableIn(root)[0] || root, { focusVisible: viaKeyboard });
}

// Forget the overlay's trap and, unless restore is false, focus the element
// recorded when it opened, or the world canvas when that element is gone or
// hidden. Focus that already moved somewhere else (another overlay) is left
// alone. Returns the recorded element so a replacement overlay can inherit it.
export function releaseFocus(root, { restore = true } = {}) {
  delete root?.dataset?.focusQuiet;
  const idx = traps.findIndex((t) => t.root === root);
  if (idx < 0) return null;
  const [{ returnTo }] = traps.splice(idx, 1);
  const active = document.activeElement;
  if (restore && (!active || active === document.body || root.contains(active))) {
    if (isVisible(returnTo)) returnTo.focus({ preventScroll: true });
    // A trigger that became disabled or inert meanwhile refuses focus silently.
    if (document.activeElement !== returnTo) document.getElementById('scene')?.focus({ preventScroll: true });
  }
  return returnTo;
}

// Toggle .fade-top and .fade-bottom classes on a vertically scrollable container
// based on whether content extends past its visible top or bottom edges.
export function syncScrollFade(el) {
  if (!el) return { canUp: false, canDown: false };
  const maxScroll = el.scrollHeight - el.clientHeight;
  const canUp = maxScroll > 2 && el.scrollTop > 2;
  const canDown = maxScroll > 2 && el.scrollTop < maxScroll - 2;
  el.classList.toggle('fade-top', canUp);
  el.classList.toggle('fade-bottom', canDown);
  return { canUp, canDown };
}

