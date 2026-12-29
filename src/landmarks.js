// The surface landmarks of Serath — one table that drives every place a
// landmark is wired: the interactable (cue, milestone, prompt, flash), the
// fresh-expedition reset, the per-frame proximity shimmer and the ambient hum.
// Pure data (no three.js), so Node tests can check it against the codex
// milestones, the sound cues and the hum voices.
//
// Each entry:
//   key        the handle on `outside` (outside.<key>), built by outside.js
//   milestone  the codex milestone the interaction unlocks (src/codex.js)
//   persistent a stored hold: the interaction holds the signal on until a
//              fresh expedition disarms it. Derived landmarks only pulse.
//   update     the extra arguments (at most two) obj.update(dt, ...) takes,
//              read from the frame context { t, shimmer, sun, windSwell }
//   shimmer    proximity glow: clamp(1 - dist / range, 0, 1), measured from
//              obj[anchor] when an anchor is named, else from obj itself
//   interact   the gaze prompt: id, height of the prompt above the landmark (y)
//              or the obj[anchor] point it sits on, radius / maxDist, the
//              label and action, the cue (and its gain) and the two flashes.
//              answers: other landmarks that fire their one-shot pulse too.
//              onInteract(ctx, isNew): a side effect after the milestone; a
//              returned string replaces the flash.
//   hum        the ambient voice (LANDMARK_HUM_DEFS id in ambientVoices.js),
//              its height above the landmark, an optional gate and extras.
//              Its audible range comes from the voice definition.

const held = (o) => o.isHeld?.() === true;
const swell = (_o, ctx) => ({ swell: ctx.windSwell });

// Aim for the interaction itself (the cup on the shore, not the middle of the lagoon).
export function landmarkPoint(lm) {
  return lm.interact.anchor ? lm.obj[lm.interact.anchor] : lm.obj;
}

// The trail lives in the session pin. Keep the first stop fixed through detours,
// then measure the next leg from that site, just as the map preview did.
export function surveyTrail(landmarks, milestones, from, pin) {
  const remaining = landmarks.filter((lm) => !milestones.has(lm.milestone));
  const logged = landmarks.length - remaining.length;
  const current = landmarks.find((lm) => pin === `trail:${lm.key}`);
  let origin = current ? landmarkPoint(current) : from;
  const stops = [];
  if (current && !milestones.has(current.milestone)) {
    stops.push(current);
    remaining.splice(remaining.indexOf(current), 1);
  }
  while (remaining.length && stops.length < 3) {
    let best = Infinity, nearest = 0;
    for (const [i, lm] of remaining.entries()) {
      const at = landmarkPoint(lm);
      const distance = Math.hypot(at.x - origin.x, at.z - origin.z);
      if (distance < best) { nearest = i; best = distance; }
    }
    const [stop] = remaining.splice(nearest, 1);
    stops.push(stop);
    origin = landmarkPoint(stop);
  }
  return { logged, stops, pin: stops.length ? `trail:${stops[0].key}` : null };
}

export const LANDMARKS = [
  {
    key: 'beacon', milestone: 'ridge', persistent: true, update: [],
    interact: {
      id: 'signalRidge', y: 3.4, radius: 3.2, maxDist: 10,
      label: 'RE-ARM THE SIGNAL RIDGE BEACON', action: 'SIGNAL', cue: 'signal', gain: 0.9,
      flashNew: 'Signal Ridge re-armed — the way to Mining Camp 04 is lit.',
      flashRepeat: 'Signal Ridge holds its steady pulse.',
    },
    hum: { key: 'beacon', y: 4, when: held },
  },
  {
    key: 'spire', milestone: 'spire', persistent: true, update: [],
    interact: {
      id: 'choirSpire', y: 3.4, radius: 3.4, maxDist: 10,
      label: 'RESONATE THE CHOIR SPIRE', action: 'RESONATE', cue: 'choir', gain: 0.9,
      flashNew: 'Resonant Choir Spire struck — the full chorus sings beneath the mesa.',
      flashRepeat: 'The Choir Spire already hums — its hold is lit.',
      // Resonating reveals the spire's own crystal species in the codex.
      onInteract({ codex }, isNew) {
        const species = codex.discoverSpecies(4);
        if (!isNew && species.isNewType) return 'Resonant Choir Spire revealed — Resonant Choir Spire crystal logged.';
        return undefined;
      },
    },
    hum: { key: 'spire', y: 4, when: held },
  },
  {
    key: 'cavity', milestone: 'cavity', persistent: false, update: ['sun'],
    interact: {
      id: 'piezoCavity', y: 2.55, radius: 3.4, maxDist: 10,
      label: 'LISTEN AT THE PIEZO CAVITY', action: 'LISTEN', cue: 'cavity', gain: 0.85,
      flashNew: 'Listened at the Piezo Cavity — the deep mantle answers.',
      flashRepeat: 'The Piezo Cavity hums quietly — it holds no new signal.',
    },
    // The resonance is derived from the sun, so the hum follows it, not a hold.
    hum: { key: 'cavity', y: 2, when: (o) => o.isResonating?.() === true, extra: (o) => ({ res: o.resonance }) },
  },
  {
    key: 'lens', milestone: 'lens', persistent: true, update: [],
    interact: {
      id: 'meridianLens', y: 5.4, radius: 3.4, maxDist: 11,
      label: 'SURVEY THE FRONTIER', action: 'SURVEY', cue: 'survey', gain: 0.85,
      flashNew: 'Meridian Lens aligned — the survey reaches the beacon, the spire and the cavity.',
      flashRepeat: 'The Meridian Lens holds its survey — the frontier answers.',
      // The survey reaches the field: each of these answers with its pulse.
      answers: ['beacon', 'spire', 'cavity'],
    },
    hum: { key: 'lens', y: 6, when: held },
  },
  {
    key: 'windvane', milestone: 'windwatch', persistent: false, update: [],
    interact: {
      id: 'windvane', y: 6.2, radius: 3.2, maxDist: 10,
      label: 'LOG THE WIND', action: 'LOG', cue: 'vane', gain: 0.85,
      flashNew: 'The Windvane settles on the reading — the ridge is logged.',
      flashRepeat: 'The Windvane settles on the same wind.',
    },
    hum: { key: 'vane', y: 8.9 },
  },
  {
    key: 'hollow', milestone: 'hollow', persistent: true, update: [],
    interact: {
      id: 'hollowSpire', y: 4.4, radius: 3.4, maxDist: 11,
      label: 'AWAKEN THE HOLLOW SPIRE', action: 'AWAKEN', cue: 'hollow', gain: 0.9,
      flashNew: 'The Hollow Spire wakes — the old signal burns again.',
      flashRepeat: 'The Hollow Spire holds its old signal.',
    },
    hum: { key: 'hollow', y: 4, when: held },
  },
  {
    key: 'drift', milestone: 'driftstones', persistent: false, update: ['shimmer'],
    shimmer: { range: 70 },
    interact: {
      id: 'driftstones', y: 4.6, radius: 3.4, maxDist: 11,
      label: 'RING THE DRIFTSTONES', action: 'RING', cue: 'driftstone', gain: 0.85,
      flashNew: 'The Driftstones ring — the nine stones answer the drift.',
      flashRepeat: 'The Driftstones answer the same wind.',
    },
    hum: { key: 'drift', y: 2.6 },
  },
  {
    key: 'gate', milestone: 'duskgate', persistent: false, update: ['shimmer'],
    shimmer: { range: 64 },
    interact: {
      id: 'duskgate', y: 5.0, radius: 2.6, maxDist: 12,
      label: 'OPEN THE DUSK GATE', action: 'OPEN', cue: 'duskgate', gain: 0.85,
      flashNew: 'The Dusk Gate opens — the western frontier passes through.',
      flashRepeat: 'The Dusk Gate passes the same dusk.',
    },
    hum: { key: 'gate', y: 2.4 },
  },
  {
    key: 'shelter', milestone: 'shelter', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'shelter', y: 2.9, radius: 2.6, maxDist: 11,
      label: 'REST AT THE WAYSIDE', action: 'REST', cue: 'shelter', gain: 0.85,
      flashNew: 'The Wayside Shelter answers — the road rests a moment.',
      flashRepeat: 'The Wayside Shelter rests the same way.',
    },
    hum: { key: 'shelter', y: 2.3 },
  },
  {
    key: 'well', milestone: 'well', persistent: false, update: ['shimmer'],
    shimmer: { range: 48 },
    interact: {
      id: 'well', y: 2.6, radius: 2.4, maxDist: 11,
      label: 'LOOK INTO THE WELL', action: 'LOOK', cue: 'well', gain: 0.85,
      flashNew: 'The Dry Well answers — the camp\'s water source, gone dry.',
      flashRepeat: 'The Dry Well answers the same way.',
    },
    hum: { key: 'well', y: 2.6 },
  },
  {
    key: 'crag', milestone: 'crag', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'crag', y: 2.9, radius: 2.6, maxDist: 11,
      label: 'READ THE PALE CRAG', action: 'READ', cue: 'crag', gain: 0.85,
      flashNew: 'The Pale Crag answers — the thin quartz vein catches the light.',
      flashRepeat: 'The Pale Crag answers the same way.',
    },
    hum: { key: 'crag', y: 2.4 },
  },
  {
    key: 'cairn', milestone: 'cairn', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'cairn', y: 2.2, radius: 2.4, maxDist: 11,
      label: 'READ THE AMBER CAIRN', action: 'READ', cue: 'cairn', gain: 0.85,
      flashNew: 'The Amber Cairn answers — the amber seam catches the light.',
      flashRepeat: 'The Amber Cairn answers the same way.',
    },
    hum: { key: 'cairn', y: 2.2 },
  },
  {
    key: 'horn', milestone: 'horn', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'horn', y: 6.85, radius: 2.6, maxDist: 11,
      label: 'RING THE GALE HORN', action: 'RING', cue: 'horn', gain: 0.85,
      flashNew: 'The Gale Horn sounds — the frontier answers with a swell of wind.',
      flashRepeat: 'The Gale Horn sounds the same way.',
      // The one landmark that blows the wind itself: a swell of the dust drift.
      onInteract({ life }) { life?.swellWind?.(3.5); },
    },
    hum: { key: 'horn', y: 2.4 },
  },
  {
    key: 'harp', milestone: 'harp', persistent: false, update: ['shimmer', 'windSwell'],
    shimmer: { range: 52 },
    interact: {
      id: 'harp', y: 4.6, radius: 2.8, maxDist: 11,
      label: 'PLAY THE WINDHARP', action: 'PLAY', cue: 'harp', gain: 0.85,
      flashNew: 'The Windharp’s quartz reeds catch the valley crosswind — a natural fifth tuned long before Kestrel landed.',
      flashRepeat: 'The Windharp hums cleanly into the basin gale.',
    },
    hum: { key: 'harp', y: 2.4, extra: swell },
  },
  {
    key: 'bell', milestone: 'dustbell', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'bell', y: 1.3, radius: 2.9, maxDist: 11,
      label: 'TAP THE DUST BELL', action: 'TAP', cue: 'dustbell', gain: 0.9,
      flashNew: 'A deep bronze chime rolls out of the Dust Bell — Vane used to ring it to map the storm fronts.',
      flashRepeat: 'The Dust Bell rings clear across the flats.',
    },
    hum: { key: 'bell', y: 1.3 },
  },
  {
    key: 'hearth', milestone: 'hearth', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'hearth', y: 1.05, radius: 2.6, maxDist: 11,
      label: 'STOKE THE HEARTH', action: 'STOKE', cue: 'hearth', gain: 0.9,
      flashNew: 'Embers catch inside the camp hearth — Sol 125 survey rations still tucked beneath the windbreak.',
      flashRepeat: 'The camp hearth holds a steady amber glow.',
    },
    hum: { key: 'hearth', y: 1.05 },
  },
  {
    key: 'sunstalk', milestone: 'sunstalk', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'sunstalk', y: 2.15, radius: 2.6, maxDist: 11,
      label: 'PINCH THE SUNSTALK', action: 'PINCH', cue: 'sunstalk', gain: 0.9,
      flashNew: 'Luminous pollen drifts upward from the Sunstalk — native flora still blooming to the mantle pulse.',
      flashRepeat: 'Golden pollen lifts off the Sunstalk’s petals.',
    },
    hum: { key: 'sunstalk', y: 2.1 },
  },
  {
    key: 'kite', milestone: 'kite', persistent: false, update: ['shimmer', 'windSwell'],
    shimmer: { range: 52 },
    interact: {
      id: 'kite', y: 4.55, radius: 2.4, maxDist: 11,
      label: 'HOIST THE KITE', action: 'HOIST', cue: 'kite', gain: 0.85,
      flashNew: 'Tenzin’s Survey Kite snaps taut into the upper current, ribbon pointing straight toward Vespera’s rise.',
      flashRepeat: 'The Survey Kite rides steady on the high wind.',
    },
    hum: { key: 'kite', y: 4.62, extra: swell },
  },
  {
    key: 'starwell', milestone: 'starwell', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'starwell', y: 0.95, radius: 2.2, maxDist: 11,
      label: 'LOOK INTO THE STARWELL', action: 'LOOK', cue: 'starwell', gain: 0.85,
      flashNew: 'The First Choir Starwell mirrors constellations that haven’t aligned since before humanity left Earth.',
      flashRepeat: 'The Starwell’s dark glass holds the upper belt still.',
    },
    hum: { key: 'starwell', y: 0.85 },
  },
  {
    key: 'hourglass', milestone: 'hourglass', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'hourglass', y: 1.55, radius: 2.2, maxDist: 11,
      label: 'READ THE HOURGLASS', action: 'READ', cue: 'hourglass', gain: 0.85,
      flashNew: 'Quartz sand turns inside the First Choir Hourglass — measuring orbital resonance instead of human hours.',
      flashRepeat: 'Fine piezo-quartz trickles cleanly through the glass.',
    },
    hum: { key: 'hourglass', y: 1.55 },
  },
  {
    key: 'sagetree', milestone: 'sagetree', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'sagetree', y: 2.4, radius: 2.6, maxDist: 12,
      label: 'STIR THE SAGE TREE', action: 'STIR', cue: 'sagetree', gain: 0.85,
      flashNew: 'The ancient Sage Tree shivers — roots tapped directly into the singing aquifers below the basin.',
      flashRepeat: 'Silver-lilac leaves rustle overhead in the breeze.',
    },
    hum: { key: 'sagetree', y: 5.4 },
  },
  {
    key: 'glowcap', milestone: 'glowcap', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'glowcap', y: 1.15, radius: 2.4, maxDist: 12,
      label: 'WAKE THE GLOWCAPS', action: 'WAKE', cue: 'glowcap', gain: 0.85,
      flashNew: 'The Glowcap Ring wakes in a bioluminescent ripple — Strider herds graze around these rings at dusk.',
      flashRepeat: 'Soft cyan light ripples round the fungal ring.',
    },
    hum: { key: 'glowcap', y: 1.15 },
  },
  {
    key: 'roost', milestone: 'roost', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'roost', y: 2.7, radius: 2.6, maxDist: 11,
      label: 'LISTEN AT THE MOTH ROOST', action: 'LISTEN', cue: 'roost', gain: 0.85,
      flashNew: 'Dozens of dusk-moths lift from the roost, wings carrying a faint harmonic hum matched to the Choir Spire.',
      flashRepeat: 'Luminous moths spiral gently above the roost.',
    },
    hum: { key: 'roost', y: 2.5 },
  },
  {
    key: 'compass', milestone: 'compass', persistent: false, update: ['shimmer', 'player'],
    shimmer: { range: 52 },
    interact: {
      id: 'compass', y: 3.1, radius: 2.6, maxDist: 11,
      label: 'READ THE COMPASS', action: 'READ', cue: 'compass', gain: 0.85,
      flashNew: 'Kestrel’s brass range-compass locks back toward the landing pad — planted by Okafor on Sol 4.',
      flashRepeat: 'The compass needle points steady toward Kestrel Outpost.',
    },
    hum: { key: 'compass', y: 3.3 },
  },
  {
    key: 'orrery', milestone: 'orrery', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'orrery', y: 2.95, radius: 2.6, maxDist: 11,
      label: 'READ THE ORRERY', action: 'READ', cue: 'orrery', gain: 0.85,
      flashNew: 'The First Choir Orrery spins into lock — Serath, Vespera Shard, and Comet Halcyon turning as one chord.',
      flashRepeat: 'The miniature brass rings trace the system’s silent dance.',
    },
    hum: { key: 'orrery', y: 2.9 },
  },
  {
    key: 'lanternpost', milestone: 'lanternpost', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'lanternpost', y: 3.55, radius: 2.6, maxDist: 11,
      label: 'LIGHT THE LANTERN', action: 'LIGHT', cue: 'lanternpost', gain: 0.85,
      flashNew: 'The trail lantern flares warm amber — one of the last markers Lindqvist wired before the Sol 126 blackout.',
      flashRepeat: 'The trail lantern burns warm against the lavender dusk.',
    },
    hum: { key: 'lanternpost', y: 3.55 },
  },
  {
    key: 'dial', milestone: 'dial', persistent: false, update: ['shimmer', 'sun'],
    shimmer: { range: 52 },
    interact: {
      id: 'dial', y: 2.85, radius: 2.4, maxDist: 11,
      label: 'LOG THE SUN', action: 'LOG', cue: 'dial', gain: 0.85,
      flashNew: 'The ridge Sundial catches the lilac sun — notched with both Kestrel hours and ancient Choir harmonics.',
      flashRepeat: 'The Sundial’s shadow ticks slowly across the ridge.',
    },
    hum: { key: 'dial', y: 2.9 },
  },
  {
    key: 'lagoon', milestone: 'lagoon', persistent: false, update: ['t', 'shimmer'],
    // The rim veil sits at the shore cup's dais, so the glow measures from it.
    shimmer: { range: 34, anchor: 'dais' },
    interact: {
      id: 'lagoon', anchor: 'cup', radius: 2.4, maxDist: 11,
      label: 'SIP THE STILL WATER', action: 'SIP', cue: 'lagoon', gain: 0.85,
      flashNew: 'Stillwater Lagoon reflects the entire belt — untouched by the Sol 126 drawdown that emptied the Dry Well.',
      flashRepeat: 'Ripples fade across the mirror-bright lagoon.',
    },
    hum: { key: 'lagoon', y: 1.4 },
  },
  {
    key: 'chimetree', milestone: 'chimetree', persistent: false, update: ['shimmer', 'windSwell'],
    shimmer: { range: 52 },
    interact: {
      id: 'chimetree', y: 3.5, radius: 2.6, maxDist: 11,
      label: 'READ THE CHIME TREE', action: 'READ', cue: 'chimetree', gain: 0.85,
      flashNew: 'Quartz pendants clash softly in the Chime Tree — an ancient First Choir wind-relay still answering the plain.',
      flashRepeat: 'Suspended crystal chimes ring softly in the breeze.',
    },
    hum: { key: 'chimetree', y: 3.85 },
  },
  {
    key: 'ribcage', milestone: 'ribcage', persistent: false, update: ['shimmer'],
    shimmer: { range: 52 },
    interact: {
      id: 'ribcage', y: 2.1, radius: 2.4, maxDist: 11,
      label: 'READ THE FOSSIL RIBS', action: 'READ', cue: 'ribcage', gain: 0.85,
      flashNew: 'Leviathan bones older than the mesas — a pale violet pulse runs down the fossil spine as you touch it.',
      flashRepeat: 'Ancient fossil ribs hum faintly beneath the dust.',
    },
    hum: { key: 'ribcage', y: 2.6 },
  },
];
