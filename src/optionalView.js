// Optional UI module/asset construction is terminal for this document. The
// browser can cache a failed module fetch, so a render loop must not retry it
// (or keep creating rejected promises). A full reload starts a fresh attempt.
export function createTerminalLoader(factory, label, onUnavailable) {
  let pending = null;
  return () => (pending ??= Promise.resolve().then(factory).catch((err) => {
    console.warn(`${label} unavailable:`, err);
    onUnavailable?.();
    return null;
  }));
}

// Render a visible, text-only status inside the panel rather than retaining
// unrelated tab content or leaving a blank modal after an optional load fails.
export function renderOptionalStatus(body, message) {
  if (!body) return;
  if (body.firstElementChild?.dataset?.optionalStatus === 'true' && body.firstElementChild.textContent === message) return;
  const note = document.createElement('p');
  note.dataset.optionalStatus = 'true';
  note.setAttribute('role', 'status');
  note.textContent = message;
  body.replaceChildren(note);
}
