// Offline play: hand the service worker the list of files the page loaded, so
// it can keep a copy of each. A deploy brings a new worker with a new, empty
// cache that takes over mid-visit, so the list is sent again whenever control
// changes. `schedule` picks when each send runs.
export function keepOffline(container, listUrls, schedule = (run) => run()) {
  let registration;
  // A hard reload leaves the page uncontrolled, so fall back to the active worker.
  const send = () => (container.controller ?? registration?.active)?.postMessage({ precache: listUrls() });
  const queue = () => schedule(send);
  container.addEventListener('controllerchange', queue);
  container.register('./sw.js').then(() => container.ready).then((reg) => {
    registration = reg;
    queue();
  }).catch(() => { /* offline support is optional */ });
}
