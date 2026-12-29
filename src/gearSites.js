// Where the field kit is hidden: four lockers that each hold a tool, twelve
// salvage pods and four Warden vaults. Plain data, shared by the placement
// passes in outside.js, the gear system and the tests.
export const LOCKERS = [
  { id: 'multitool', x: -12.4, z: -20.4, yaw: 0.5, gear: 'multitool', give: {} },
  { id: 'jetpack', x: -14, z: -60, yaw: 0.35, gear: 'jetpack', give: { beryl: 10 } },
  { id: 'blaster', x: 82, z: -82, yaw: -0.8, gear: 'blaster', give: { ferrite: 20 } },
  { id: 'grapple', x: 160, z: -98, yaw: -1.2, gear: 'grapple', give: { quartz: 20 } },
];

export const PODS = [
  { id: 'pod-1', x: -44, z: 56, give: { ferrite: 30, quartz: 15 } },
  { id: 'pod-2', x: -80, z: 104, give: { beryl: 35 } },
  { id: 'pod-3', x: 82, z: 56, give: { quartz: 40 } },
  { id: 'pod-4', x: 112, z: -58, give: { ferrite: 45 } },
  { id: 'pod-5', x: 196, z: -196, give: { sungold: 12, ferrite: 20 } },
  { id: 'pod-6', x: -158, z: -238, give: { sungold: 15 } },
  { id: 'pod-7', x: 10, z: -160, give: { beryl: 25, quartz: 15 } },
  { id: 'pod-8', x: -218, z: 8, give: { core: 1, beryl: 20 } },
  { id: 'pod-9', x: 4, z: -304, give: { core: 1, quartz: 25 } },
  { id: 'pod-10', x: -98, z: -196, give: { ferrite: 30, beryl: 20 } },
  { id: 'pod-11', x: 176, z: -248, give: { sungold: 12, beryl: 15 }, fresh: true },
  { id: 'pod-12', x: -218, z: -210, give: { core: 1, quartz: 15 }, fresh: true },
].map((p, i) => ({ yaw: i * 1.7, ...p }));

export const VAULTS = [
  { id: 'vault-road', x: 124, z: -160, name: 'Road Vault' },
  { id: 'vault-north', x: 28, z: -226, name: 'North Vault' },
  { id: 'vault-west', x: -92, z: 8, name: 'West Vault' },
  { id: 'vault-sovereign', x: -168, z: -210, boss: true, name: 'Sovereign Vault', fresh: true },
];

export const CACHES = [...LOCKERS, ...PODS];

// Rows for LANDMARK_EXCLUSIONS. The locker by the airlock ramp stands on the
// apron, which every placement pass already leaves clear. Newly added frontier
// sites use scatter: 0 so existing saved crystal cluster indices never shift.
export const GEAR_EXCLUSIONS = [
  ...CACHES.filter((c) => c.id !== 'multitool').map((c) => ({ name: c.id, x: c.x, z: c.z, r: 1.6, mesa: 10, scatter: c.fresh ? 0 : 9, sage: 5 })),
  ...VAULTS.map((v) => ({ name: v.id, x: v.x, z: v.z, r: 6, mesa: 14, scatter: v.fresh ? 0 : 13, sage: 9 })),
];
