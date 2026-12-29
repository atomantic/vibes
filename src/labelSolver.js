// Obstacle-aware 2D label placement solver shared by WorldMap and GalaxyMap.
import { clamp } from './util.js';

const DEFAULT_SIZE = 720;
const DEFAULT_LEADER_RADIUS = 16;

function overlapArea(a, b) {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  if (ox <= 0) return 0;
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return oy > 0 ? ox * oy : 0;
}

export function placeLabels(labels, obstacles = [], opts = {}) {
  const width = opts.width ?? opts.size ?? DEFAULT_SIZE;
  const height = opts.height ?? opts.size ?? DEFAULT_SIZE;
  const pad = opts.pad ?? 4;
  const minX = opts.padLeft ?? pad;
  const maxX = width - (opts.padRight ?? pad);
  const minY = opts.padTop ?? pad;
  const maxY = height - (opts.padBottom ?? pad);
  const defaultH = opts.labelHeight ?? 15;
  const labelMargin = opts.labelMargin ?? 2;
  const farStep = opts.farStep ?? 14;
  const gapScale = opts.gapScale ?? 1;
  const leaderRadius = opts.leaderRadius ?? DEFAULT_LEADER_RADIUS;
  const extraRings = opts.extraRings ?? 0;

  const ordered = labels.map((item, idx) => ({ item, idx }))
    .sort((a, b) => (a.item.priority ?? 5) - (b.item.priority ?? 5) || a.idx - b.idx);
  const placedBoxes = [];
  const results = [];

  for (const { item } of ordered) {
    const w = item.width ?? 0;
    const h = item.height ?? defaultH;
    const baseR = Math.max(item.radius ?? 6, 6);
    const baseRx = Math.max(item.radiusX ?? baseR, 6);
    const baseRy = Math.max(item.radiusY ?? baseR, 6);
    const padGap = (baseR >= leaderRadius ? 6 : 4) * gapScale;
    const rings = [
      { gapX: baseRx + padGap, gapY: baseRy + padGap, outer: false, dense: false },
      { gapX: baseRx + padGap + farStep, gapY: baseRy + padGap + farStep, outer: true, dense: false },
    ];
    for (let extra = 1; extra <= extraRings; extra++) {
      const step = farStep * (extra + 1);
      rings.push({ gapX: baseRx + padGap + step, gapY: baseRy + padGap + step, outer: true, dense: true });
    }
    let best = null;

    for (const ring of rings) {
      const dx = ring.gapX;
      const dy = ring.gapY;
      const diagX = dx * 0.86;
      const diagY = dy * 0.86;
      const candidates = [
        [item.x + dx, item.y],
        [item.x - dx - w, item.y],
        [item.x - w / 2, item.y - dy - h / 2],
        [item.x - w / 2, item.y + dy + h / 2],
        [item.x + diagX, item.y + diagY + h / 2],
        [item.x + diagX, item.y - diagY - h / 2],
        [item.x - diagX - w, item.y - diagY - h / 2],
        [item.x - diagX - w, item.y + diagY + h / 2],
      ];
      if (ring.dense) {
        candidates.push(
          [item.x + dx, item.y - dy * 0.5],
          [item.x + dx, item.y + dy * 0.5],
          [item.x - dx - w, item.y - dy * 0.5],
          [item.x - dx - w, item.y + dy * 0.5],
          [item.x + dx * 0.5 - w / 2, item.y - dy - h / 2],
          [item.x - dx * 0.5 - w / 2, item.y - dy - h / 2],
          [item.x + dx * 0.5 - w / 2, item.y + dy + h / 2],
          [item.x - dx * 0.5 - w / 2, item.y + dy + h / 2],
        );
      }
      for (const [rawX, rawCy] of candidates) {
        const x = clamp(rawX, minX, Math.max(minX, maxX - w));
        const cy = clamp(rawCy, minY + h / 2, Math.max(minY + h / 2, maxY - h / 2));
        const box = { x0: x, y0: cy - h / 2, x1: x + w, y1: cy + h / 2 };
        const paddedBox = {
          x0: box.x0 - labelMargin,
          y0: box.y0 - labelMargin,
          x1: box.x1 + labelMargin,
          y1: box.y1 + labelMargin,
        };
        let score = 0;
        for (const p of placedBoxes) score += overlapArea(paddedBox, p) * 2;
        for (const o of obstacles) score += overlapArea(box, o);
        if (score === 0) {
          best = { x, y: cy, box, outer: ring.outer, score: 0 };
          break;
        }
        if (!best || score < best.score) {
          best = { x, y: cy, box, outer: ring.outer, score };
        }
      }
      if (best && best.score === 0) break;
    }

    placedBoxes.push(best.box);
    results.push({
      ...item,
      labelX: best.x,
      labelY: best.y,
      box: best.box,
      outer: best.outer,
      leader: best.outer || baseR >= leaderRadius,
    });
  }
  return results;
}
