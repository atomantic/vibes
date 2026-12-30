// The field pack: what can be carried, what each find unlocks and what can be
// built from it. Pure data and arithmetic over the codex, so it saves, resets
// and follows other tabs exactly as the rest of an expedition does.
export const ITEMS = {
  ferrite: { name: 'Ferrite', color: '#c3b6d6', from: 'Boulders', desc: 'The bones of a Pack Frame and every piece of field tech.' },
  quartz: { name: 'Lilac Quartz', color: '#ffa6e6', from: 'Pink crystal clusters', desc: 'Resonates at 412 Hz. Cut it into a Focus Lens or weave it into your shield.' },
  beryl: { name: 'Cyan Beryl', color: '#9df3ff', from: 'Cyan crystal clusters', desc: 'Stores a charge for Life Cells, thrusters and blaster coils.' },
  sungold: { name: 'Sungold', color: '#ffc94d', from: 'Mesa summits and Warden vaults', desc: 'Heatproof metal for jet nozzles, the Plasma Lance and emergency hull repairs.' },
  core: { name: 'Warden Core', color: '#ff8978', from: 'Defeated Wardens and Raiders', desc: 'Power source for advanced upgrades. Melt one down for Sungold in the refinery.' },
  cell: { name: 'Life Cell', color: '#83ffcd', from: 'Refinery', limit: 2, desc: 'When your suit shield breaks, one cell fires automatically. Recover 65% shield and stay in the fight.' },
  patch: { name: 'Hull Patch', color: '#ffbb7c', from: 'Refinery', limit: 2, desc: 'At 25% hull or less, one patch seals the breach automatically. Recover 40% of maximum hull.' },
};

// Refinery batches are deliberately lossy. Minerals can trade for one another,
// but only combat or salvage can supply a new Warden Core.
export const REFINERY = {
  cell: { n: 1, cost: { ferrite: 15, beryl: 20 } },
  patch: { n: 1, cost: { ferrite: 20, sungold: 5 } },
  ferrite: { n: 10, cost: { quartz: 20 } },
  quartz: { n: 10, cost: { beryl: 20 } },
  beryl: { n: 10, cost: { ferrite: 20 } },
  sungold: { n: 10, cost: { core: 1, quartz: 10 } },
};

// `tool` gear is held in the hand and takes a number key.
export const GEAR = {
  multitool: { name: 'Mining Beam', tool: 1, desc: 'Breaks crystals, boulders and lodes into resources. Overheats if held too long.' },
  blaster: { name: 'Blaster', tool: 2, desc: 'Aim and fire the lance at a Warden primed by the mining beam to shatter it.' },
  grapple: { name: 'Grappling Hook', tool: 3, desc: 'Hold to reel yourself in, let go to fling. Reaches mesa rims.' },
  jetpack: { name: 'Jetpack', desc: 'Jump, then hold to fly. Refuels on the ground.' },
};
export const TOOLS = Object.keys(GEAR).filter((id) => GEAR[id].tool).sort((a, b) => GEAR[a].tool - GEAR[b].tool);

export const UPGRADES = {
  lens: { name: 'Focus Lens', needs: 'multitool', cost: { ferrite: 40, quartz: 40 }, desc: 'Mine 80% faster with the beam.' },
  frame: { name: 'Pack Frame', cost: { ferrite: 60, quartz: 20 }, desc: 'Six more pack slots.' },
  tanks: { name: 'Twin Tanks', needs: 'jetpack', cost: { ferrite: 50, beryl: 50 }, desc: 'Extend base jet burn from 3.6 to 6.4 seconds.' },
  cable: { name: 'Long Cable', needs: 'grapple', cost: { ferrite: 60, beryl: 30 }, desc: 'Hook range from 45 m to 80 m.' },
  coil: { name: 'Overcharge Coil', needs: 'blaster', cost: { beryl: 40, core: 2 }, desc: 'Increase base power by 70% on every blaster frame.' },
  capacitor: { name: 'Harmonic Capacitor', needs: 'blaster', cost: { sungold: 35, core: 2 }, desc: 'Critical hits arc to nearby Wardens and restore suit shield.' },
  weave: { name: 'Shield Weave', cost: { quartz: 60, core: 2 }, desc: 'Suit shield from 100 to 175.' },
  nozzles: { name: 'Sungold Nozzles', needs: 'jetpack', cost: { sungold: 50, core: 3 }, desc: 'Fly faster and higher.' },
  phase: { name: 'Phase Thruster', cost: { sungold: 30, beryl: 40 }, desc: 'Adds a third Exo-Dash charge and speeds thruster recharge.' },
  lance: { name: 'Plasma Lance Core', needs: 'blaster', cost: { sungold: 45, core: 2 }, desc: 'Supercharges Aim+Fire Plasma Lance damage and overclocks Ibis-7 pulse cannons.' },
};

// Base figures behind the suit telemetry percentages and the jetpack and blaster
// math. Shared so the displayed percentages cannot drift from the simulation.
export const JET_BURN_SECONDS = { base: 3.6, tanks: 6.4 };
export const BLASTER_DAMAGE = { base: 20, coil: 34 };

export const STACK = 100;
const BASE_SLOTS = 8;
const FRAME_SLOTS = 6;

function packSlotsUsed(pack) {
  let used = 0;
  for (const id of Object.keys(ITEMS)) {
    const n = pack[id] ?? 0;
    if (n > 0) used += Math.ceil(n / STACK);
  }
  return used;
}

export function packCapacity(upgrades, shipCargoBonus = 0) {
  const hasFrame = Boolean(upgrades && typeof upgrades.has === 'function' && upgrades.has('frame'));
  return BASE_SLOTS + (hasFrame ? FRAME_SLOTS : 0) + Math.max(0, Math.floor(Number(shipCargoBonus) || 0));
}

export function packRoom(pack, item, capacity) {
  if (!Object.hasOwn(ITEMS, item)) return 0;
  const count = pack[item] ?? 0;
  const loose = count % STACK;
  const space = Math.max(0, capacity - packSlotsUsed(pack)) * STACK + (loose ? STACK - loose : 0);
  return Math.max(0, Math.min(space, (ITEMS[item].limit ?? Infinity) - count));
}

export class Pack {
  #undoDrops = new WeakMap();

  constructor(codex) {
    this.codex = codex;
    this.shipCargoBonus = 0;
    if (this.codex && this.codex._packCargoBonus === undefined) this.codex._packCargoBonus = 0;
    this.onChange = () => {};
  }

  setShipCargoBonus(slots) {
    const next = Math.max(0, Math.floor(Number(slots) || 0));
    if (next === this.shipCargoBonus) return;
    this.shipCargoBonus = next;
    if (this.codex) this.codex._packCargoBonus = next;
    this.onChange();
  }

  has(gear) { return this.codex.gear.has(gear); }
  built(upgrade) { return this.codex.upgrades.has(upgrade); }
  count(item) { return this.codex.pack[item] ?? 0; }
  get capacity() { return packCapacity(this.codex.upgrades, this.shipCargoBonus); }
  get tools() { return TOOLS.filter((id) => this.has(id)); }

  // One entry per occupied slot; a full stack spills into the next slot.
  get slots() {
    const out = [];
    for (const id of Object.keys(ITEMS)) for (let n = this.count(id); n > 0; n -= STACK) out.push({ id, n: Math.min(STACK, n) });
    return out;
  }

  // How many more of an item fit.
  room(item) {
    return packRoom(this.codex.pack, item, this.capacity);
  }

  // Check the entire batch together. Spending a stack can free a slot for
  // output. Switching to a smaller ship never deletes existing stacks.
  canFit(give, cost = {}) {
    for (const batch of [give, cost]) {
      if (Object.entries(batch).some(([id, n]) => !Object.hasOwn(ITEMS, id) || !Number.isSafeInteger(n) || n < 0)) return false;
    }
    let used = 0;
    for (const [id, item] of Object.entries(ITEMS)) {
      const n = this.count(id) + (give[id] ?? 0) - (cost[id] ?? 0);
      if (!Number.isSafeInteger(n) || n < 0 || n > (item.limit ?? Infinity)) return false;
      used += Math.ceil(n / STACK);
    }
    return used <= Math.max(this.capacity, this.slots.length);
  }

  // Record the pod, the equipment and all of its supplies in one Codex edit.
  openCache(cache) {
    let result = null;
    this._edit(() => {
      const { gear, id } = cache;
      if (this.codex.caches.has(id)) return false;
      const fresh = Boolean(gear && !this.has(gear));
      const give = gear && !fresh ? { ...cache.give, ferrite: 30, beryl: 20 } : cache.give;
      if (!this.canFit(give)) return false;
      this.codex.caches.add(id);
      if (fresh) this.codex.gear.add(gear);
      for (const [item, n] of Object.entries(give)) this.codex.pack[item] = this.count(item) + n;
      result = { fresh, give };
    });
    return result;
  }

  // Keep the survey open when cargo is full. Reaching the same relic twice,
  // even from another tab, must never pay the bounty twice.
  completeSurvey(id, reward) {
    let claimed = false;
    this._edit(() => {
      if (!this.codex.visitedSystems.has(id) || id === 'solis-iv' || this.codex.fieldSurveys.has(id) || !this.canFit(reward)) return false;
      for (const [item, n] of Object.entries(reward)) this.codex.pack[item] = this.count(item) + n;
      this.codex.fieldSurveys.add(id);
      claimed = true;
    });
    return claimed;
  }

  // A one-time discovery reward. `done` reads the saved record, so a claim from
  // another tab counts, and nothing is paid unless the whole batch fits.
  // An optional record callback saves the discovery in the same edit.
  payOnce(done, give, record) {
    let result = 'known';
    this._edit(() => {
      if (done(this.codex)) return false;
      if (!this.canFit(give)) { result = 'full'; return false; }
      for (const [item, n] of Object.entries(give)) this.codex.pack[item] = this.count(item) + n;
      record?.(this.codex);
      result = 'paid';
    });
    return result;
  }

  refineBlocked(id) {
    if (!Object.hasOwn(REFINERY, id)) return 'unknown';
    const { cost, n } = REFINERY[id];
    if (this.count(id) + n > (ITEMS[id].limit ?? Infinity)) return 'limit';
    if (Object.entries(cost).some(([item, need]) => this.count(item) < need)) return 'cost';
    return this.canFit({ [id]: n }, cost) ? null : 'full';
  }

  refine(id) {
    let done = false;
    this._edit(() => {
      if (this.refineBlocked(id)) return false;
      const { cost, n } = REFINERY[id];
      for (const [item, need] of Object.entries(cost)) this.codex.pack[item] -= need;
      this.codex.pack[id] = this.count(id) + n;
      done = true;
    });
    return done;
  }

  saveShield() { return this._consume('cell'); }
  patchHull() { return this._consume('patch'); }

  _consume(id) {
    // Critical hull damage can happen repeatedly. Avoid saving and rebuilding
    // the kit each time a patch is absent.
    if (!this.count(id)) return false;
    let used = false;
    this._edit(() => {
      if (this.count(id) < 1) return false;
      this.codex.pack[id]--;
      used = true;
    });
    return used;
  }

  // Adds what fits and returns how many that was.
  add(item, n) {
    if (!Number.isSafeInteger(n) || n < 1) return 0;
    let took = 0;
    this._edit(() => {
      took = Math.min(n, this.room(item));
      if (took <= 0) return false;
      this.codex.pack[item] = this.count(item) + took;
    }, { defer: true });
    return took;
  }

  _isPendingReplay(replay) {
    return Boolean(this.codex?._pendingOps?.some((op) => op.kind === 'mutation' && op.replay === replay));
  }

  drop(item, n) {
    return this.dropWithUndo(item, n).dropped;
  }

  // The token is issued for this exact drop, not inferred from item/epoch.
  // Pending replay closures retain the record; unused tokens are weakly held.
  dropWithUndo(item, n) {
    if (!Object.hasOwn(ITEMS, item) || !Number.isSafeInteger(n) || n < 1) return { dropped: 0, tx: null };
    let dropped = 0;
    const record = { item, amount: 0, replayed: 0, consumed: false, replay: null };
    record.replay = () => {
      const have = this.count(item);
      const take = Math.min(have, record.amount);
      record.replayed = take;
      if (take <= 0) return false;
      this.codex.pack[item] = have - take;
      return true;
    };
    this._edit(() => {
      const have = this.count(item);
      dropped = Math.min(have, n);
      if (dropped <= 0) return false;
      record.amount = dropped;
      this.codex.pack[item] = have - dropped;
    }, { replay: record.replay });
    if (!dropped) return { dropped, tx: null };
    const tx = Object.freeze({
      kind: 'dropUndo',
      epoch: this.codex._epoch ?? 0,
      expedition: this.codex._expedition ?? null,
    });
    this.#undoDrops.set(tx, record);
    return { dropped, tx };
  }

  // Undo can only restore the specific dropped stack once. Encounter loot
  // is a separate earned credit and must never consume a drop's replay record.
  restoreDrop(item, n, tx) {
    const record = tx?.kind === 'dropUndo' ? this.#undoDrops.get(tx) : null;
    if (!record || record.consumed || record.item !== item || n !== record.amount) {
      return { restored: 0, expired: true };
    }
    return this._restoreCargo(item, n, tx, record);
  }

  restoreHeldLoot(item, n, tx) {
    if (tx?.kind !== 'heldLoot') return { restored: 0, expired: true };
    return this._restoreCargo(item, n, tx, null);
  }

  _restoreCargo(item, n, tx, record) {
    if (!Object.hasOwn(ITEMS, item) || !Number.isSafeInteger(n) || n < 1) {
      return { restored: 0, expired: false };
    }
    let restored = 0;
    let expired = false;
    let pendingDrop = false;
    this._edit(() => {
      if ((this.codex._epoch ?? 0) !== tx.epoch || (this.codex._expedition ?? null) !== tx.expedition) {
        expired = true;
        return false;
      }
      if (record) {
        record.consumed = true;
        // A completed drop is already in storage. Only an outstanding drop
        // needs to constrain the later undo to what actually replays.
        pendingDrop = this._isPendingReplay(record.replay);
      }
      restored = Math.min(n, this.room(item));
      if (restored <= 0) return false;
      this.codex.pack[item] = this.count(item) + restored;
    }, {
      // The validated intent may replay after reload() increments _epoch.
      // A verified erase, new expedition or corrupt lock discards the journal.
      replay: () => {
        if (tx.expedition !== null && (this.codex._expedition ?? null) !== tx.expedition) return false;
        const want = pendingDrop ? Math.min(restored, record.replayed) : restored;
        if (want <= 0) return false;
        const take = Math.min(want, this.room(item));
        if (take <= 0) return false;
        this.codex.pack[item] = this.count(item) + take;
        return take < want ? { overflow: { [item]: want - take } } : true;
      },
    });
    return { restored, expired };
  }

  grant(gear) {
    if (this.has(gear)) return false;
    this._edit(() => this.codex.gear.add(gear));
    return true;
  }

  // null when the upgrade can be built, otherwise the reason it cannot.
  blocked(id) {
    const u = UPGRADES[id];
    if (!u) return 'unknown';
    if (this.built(id)) return 'built';
    if (u.needs && !this.has(u.needs)) return 'gear';
    return Object.entries(u.cost).every(([item, n]) => this.count(item) >= n) ? null : 'cost';
  }

  build(id) {
    let done = false;
    this._edit(() => {
      if (this.blocked(id)) return false; // checked after the sync: another tab may have spent it
      for (const [item, n] of Object.entries(UPGRADES[id].cost)) this.codex.pack[item] -= n;
      this.codex.upgrades.add(id);
      done = true;
    });
    return done;
  }

  open(cache) {
    return Boolean(this.openCache({ id: cache, give: {} }));
  }

  _edit(fn, opts) {
    if (this.codex.edit(fn, opts)) this.onChange();
  }
}
