// Unit tests for narrow-desktop (761–960px) zone arrival banner clearance from .mission-card.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// Both elements must live inside #app so #app:has(.mission-card:not([hidden])) .zone-banner matches.
assert.match(html, /<div id="app">[\s\S]*?<div id="zoneBanner" class="zone-banner"[\s\S]*?<section id="missionCard" class="mission-card"/,
  '#zoneBanner and #missionCard must both reside inside #app');

// Narrow-desktop media query shifts .zone-banner into the open space left of .mission-card only when visible.
const narrowDesktopBlocks = [...css.matchAll(/@media\s*\(min-width:\s*761px\)\s*and\s*\(max-width:\s*960px\)\s*\{([\s\S]*?)\n\}/g)];
assert.ok(narrowDesktopBlocks.length > 0, 'missing @media (min-width: 761px) and (max-width: 960px) block');

const combinedNarrowDesktop = narrowDesktopBlocks.map((m) => m[1]).join('\n');
const bannerRule = combinedNarrowDesktop.match(/#app:has\(\.mission-card:not\(\[hidden\]\)\)\s+\.zone-banner\s*\{([^}]*)\}/);
assert.ok(bannerRule, 'missing #app:has(.mission-card:not([hidden])) .zone-banner rule in 761–960px media query');

const body = bannerRule[1];
assert.match(body, /left:\s*calc\(\(100vw\s*-\s*min\(272px,\s*30vw\)\s*-\s*16px\)\s*\/\s*2\);/,
  '.zone-banner left must center in the open space to the left of .mission-card');
assert.match(body, /max-width:\s*calc\(100vw\s*-\s*min\(272px,\s*30vw\)\s*-\s*48px\);/,
  '.zone-banner max-width must preserve 16px margin on both sides');

// Geometry sanity across the 761–960px band (0px overlap with .mission-card at right: 16px, width: min(272px, 30vw))
for (const vw of [761, 768, 800, 900, 960]) {
  const cardWidth = Math.min(272, 0.3 * vw);
  const cardLeft = vw - 16 - cardWidth;
  const bannerCenter = (vw - cardWidth - 16) / 2;
  const bannerMaxWidth = vw - cardWidth - 48;
  const bannerLeft = bannerCenter - bannerMaxWidth / 2;
  const bannerRight = bannerCenter + bannerMaxWidth / 2;
  assert.ok(bannerLeft >= 16 - 1e-6, `vw=${vw}: bannerLeft=${bannerLeft} must be >= 16`);
  assert.ok(bannerRight <= cardLeft - 16 + 1e-6, `vw=${vw}: bannerRight=${bannerRight} must leave >= 16px gap before cardLeft=${cardLeft}`);
}

console.log('zoneBannerLayout OK');
