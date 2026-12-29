// Pure-node unit tests for Character Development & 3-Branch Exo-Suit Skill Tree (src/skills.js).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerThreeLoader } from './helpers.mjs';
import { Codex } from '../src/codex.js';
import { BLASTER_DAMAGE, JET_BURN_SECONDS } from '../src/inventory.js';
import {
  SKILLS, SKILL_BRANCHES, computePilotProgress, skillState, skillUnlockBlockReason,
  unlockSkill, respecSkills, computeSkillMods,
} from '../src/skills.js';

registerThreeLoader();
const { UI } = await import('../src/ui.js');

const codex = new Codex({ persist: false });

assert.equal(SKILL_BRANCHES.length, 3, '3 distinct evolution branches');
assert.equal(SKILLS.length, 12, '12 total unlockable skills (4 tiers per branch)');

// Fresh pilot starts at Level 1 with 1 starter Skill Point
let prog = computePilotProgress(codex);
assert.equal(prog.level, 1);
assert.equal(prog.availablePoints, 1, 'starts with 1 starter skill point');
assert.equal(skillState(codex, 'van_plating'), 'available', 'tier 1 skill is unlockable immediately');
assert.equal(skillState(codex, 'van_bolts'), 'locked', 'tier 2 skill requires tier 1');
assert.equal(skillUnlockBlockReason(codex, 'van_plating'), '', 'available skill has no block reason');
const lockedReason = skillUnlockBlockReason(codex, 'van_bolts');
assert.match(lockedReason, /Capacitor Plating/, 'locked block reason names required prerequisite skill');
assert.ok(!/\bSP\b|\bDMG\b|\bADS\b|\bREQ T\d/.test(lockedReason), 'locked block reason omits forbidden acronyms');
assert.equal(skillUnlockBlockReason(codex, 'nonexistent'), '', 'unknown skill has no block reason');

// Unlock Tier 1 Vanguard skill
assert.equal(unlockSkill(codex, 'van_bolts'), false, 'cannot unlock tier 2 before tier 1');
assert.equal(unlockSkill(codex, 'van_plating'), true, 'unlocks tier 1 skill');
assert.equal(skillState(codex, 'van_plating'), 'unlocked');
assert.equal(skillUnlockBlockReason(codex, 'van_plating'), '', 'unlocked skill has no block reason');
assert.equal(skillState(codex, 'van_bolts'), 'need-sp', 'tier 2 awaits next skill point');
const needSpReason = skillUnlockBlockReason(codex, 'van_bolts');
assert.match(needSpReason, /1 skill point/i, 'need-sp block reason states 1 skill point is needed');
assert.ok(!/\bSP\b|\bDMG\b|\bADS\b|\bREQ T\d/.test(needSpReason), 'need-sp block reason omits forbidden acronyms');

let mods = computeSkillMods(codex);
assert.equal(mods.shieldBonus, 35, 'Capacitor Plating adds +35 shield');
assert.equal(mods.blasterDmgMul, 1, 'Overclocked Bolts inactive until unlocked');

// Gaining expedition mastery levels up pilot and grants more Skill Points
codex.recordBioScan('strider');
codex.recordBioScan('skyray');
codex.recordBioScan('fungal');
codex.recordBioScan('freighter');
codex.markFlag('wreckSalvaged');
prog = computePilotProgress(codex);
assert.ok(prog.level >= 2, `pilot leveled up from discoveries (level=${prog.level}, xp=${prog.xp})`);
assert.ok(prog.availablePoints >= 1, 'new level grants skill points');

assert.equal(unlockSkill(codex, 'van_bolts'), true, 'unlocks tier 2 once SP earned');
mods = computeSkillMods(codex);
assert.equal(mods.blasterDmgMul, 1.3, 'Overclocked Bolts boosts blaster damage');

// Respec refunds all spent skill points cleanly
assert.equal(respecSkills(codex), true, 'respec refunds spent points');
assert.equal(codex.skills.size, 0);
assert.equal(computeSkillMods(codex).shieldBonus, 0);
assert.equal(computePilotProgress(codex).availablePoints, computePilotProgress(codex).totalPoints);

// Descriptions must match what the simulation does (issue #359).
const siphon = SKILLS.find((s) => s.id === 'van_siphon');
assert.ok(!/critical/i.test(siphon.desc), 'Harmonic Siphon only restores shield on takedowns');
assert.match(siphon.desc, /takedowns/);
const xpLine = (await readFile(new URL('../index.html', import.meta.url), 'utf8')).match(/Earn XP from[^<]*/)[0];
assert.ok(!/takedown/i.test(xpLine), 'XP sources do not list Warden takedowns (no kill XP term)');

// Suit telemetry percentages come from the same constants as the simulation (issue #359).
assert.equal(Math.round(JET_BURN_SECONDS.tanks / JET_BURN_SECONDS.base * 100), 178, 'Twin Tanks jetpack reads 178%');
assert.equal(Math.round(BLASTER_DAMAGE.coil / BLASTER_DAMAGE.base * 100), 170, 'Overcharge Coil blaster reads 170%');

// Player-facing skill and UI copy must omit internal jargon, raw IDs, and unexplained acronyms.
for (const s of SKILLS) {
  assert.ok(!/\bDMG\b/.test(s.short) && !/\bDMG\b/.test(s.desc), `${s.id} copy omits DMG acronym`);
  assert.ok(!/\bADS\b/.test(s.short) && !/\bADS\b/.test(s.desc), `${s.id} copy omits ADS acronym`);
}
const uiSrc = await readFile(new URL('../src/ui.js', import.meta.url), 'utf8');
assert.ok(!/NEW GRAV-ORB RECORD!\s*toast/i.test(uiSrc), 'Codex toy copy omits "toast" UI jargon');
assert.ok(
  !/draw calls/i.test(uiSrc) || /devTelemetry\s*\?[^;]*draw calls/i.test(uiSrc),
  'Default FPS readout omits renderer draw calls unless devTelemetry is enabled',
);
assert.ok(!/REQ T\$\{/.test(uiSrc) && !/\bREQ T\d/.test(uiSrc), 'Skill tree badges omit terse REQ T codes');
assert.ok(!/log\.id\.toUpperCase\(\)/.test(uiSrc), 'Locked crew log hints omit raw log.id.toUpperCase()');
for (const code of ['DMG', 'SHD', 'WRP', 'AGI', 'CRG']) {
  assert.ok(!new RegExp(`['"]${code}['"]`).test(uiSrc), `Starship Hangar omits 3-letter stat code ${code}`);
}
assert.ok(!/UNLOCK · 1 SP|NEED 1 SP|SP READY/.test(uiSrc), 'Skill tree UI omits unexplained SP codes');
const skillsSrc = await readFile(new URL('../src/skills.js', import.meta.url), 'utf8');
const htmlSrc = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const mainSrc = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

// Outside View disabled hint copy must point to the orbital Shearwater (above ABOARD_AT=2000), not surface Kestrel.
const outsideBtnMatch = htmlSrc.match(/<button[^>]*id="outsideView"[^>]*>/);
assert.ok(outsideBtnMatch, 'index.html includes #outsideView button');
const outsideTitleMatch = outsideBtnMatch[0].match(/title="([^"]*)"/);
assert.ok(outsideTitleMatch && /Shearwater/i.test(outsideTitleMatch[1]), '#outsideView title refers to the Shearwater');
assert.ok(!/Kestrel/i.test(outsideTitleMatch[1]), '#outsideView title does not misdirect player to surface Kestrel');

const outsideHintMatch = htmlSrc.match(/id="outsideViewHint"[^>]*>([^<]*)</);
assert.ok(outsideHintMatch && outsideHintMatch[1].trim().length > 0, 'index.html includes #outsideViewHint caption');
assert.match(outsideHintMatch[1], /walking aboard the Shearwater/i, '#outsideViewHint directs player aboard the Shearwater');
assert.ok(!/Kestrel/i.test(outsideHintMatch[1]), '#outsideViewHint does not misdirect player to surface Kestrel');
assert.ok(!/\bSP\b|\bDMG\b|\bADS\b|\bREQ T\d/.test(outsideHintMatch[1]), '#outsideViewHint omits forbidden acronyms');
assert.ok(!/Kestrel Station/i.test(htmlSrc), 'index.html omits nonexistent Kestrel Station copy');
assert.ok(!/Kestrel Station/i.test(mainSrc), 'src/main.js omits nonexistent Kestrel Station copy');
assert.ok(!/Kestrel Station/i.test(uiSrc), 'src/ui.js omits nonexistent Kestrel Station copy');
assert.ok(!/Need 1 SP\b/.test(skillsSrc), 'skillUnlockBlockReason copy omits SP acronym');

// Outside View gate in main.js matches orbital Shearwater (camera.position.y > ABOARD_AT) while walking.
assert.match(mainSrc, /const ABOARD_AT = 2000;/, 'ABOARD_AT threshold stays at 2000');
assert.match(
  mainSrc,
  /function toggleOutsideView\(\)[\s\S]*?camera\.position\.y > ABOARD_AT && controls\.mode === 'walk'/,
  'toggleOutsideView gates entry on orbital Shearwater (camera.position.y > ABOARD_AT) while walking',
);
assert.match(
  mainSrc,
  /const outsideEnabled = aboard && !fade && \(controls\.mode === 'walk' \|\| controls\.mode === 'outside'\);\s*ui\.setOutsideState\(\s*outsideEnabled,\s*controls\.mode === 'outside',\s*outsideEnabled \? '' : 'Available while walking aboard the Shearwater\.',\s*\);/,
  'main loop gates setOutsideState on aboard && !fade && walk/outside with Shearwater hint',
);

// UI.setOutsideState toggles disabled/title/hint cleanly and memoizes repeated frames.
let outsideWrites = 0;
const makeTrackedEl = (init = {}) => {
  const state = { ...init, removedAttrs: [] };
  return new Proxy(state, {
    set(target, prop, value) {
      if (prop !== 'removedAttrs') outsideWrites++;
      target[prop] = value;
      return true;
    },
    get(target, prop) {
      if (prop === 'removeAttribute') {
        return (attr) => {
          outsideWrites++;
          target.removedAttrs.push(attr);
          if (attr === 'title') target.title = '';
        };
      }
      if (prop === 'getAttribute') return (attr) => target[attr] ?? null;
      return target[prop];
    },
  });
};
const mockOutsideBtn = makeTrackedEl({ disabled: false, textContent: 'Outside View', title: '' });
const mockOutsideHint = makeTrackedEl({ hidden: true, textContent: '' });
const mockUi = { outsideBtn: mockOutsideBtn, outsideHint: mockOutsideHint, _outsideState: null };

UI.prototype.setOutsideState.call(mockUi, false, false);
assert.equal(mockOutsideBtn.disabled, true, 'surface/non-walk state disables Outside View button');
assert.equal(mockOutsideBtn.textContent, 'Outside view');
assert.equal(mockOutsideBtn.title, 'Available while walking aboard the Shearwater.');
assert.equal(mockOutsideHint.hidden, false, 'disabled state reveals inline hint');
assert.equal(mockOutsideHint.textContent, 'Available while walking aboard the Shearwater.');

const writesAfterDisabled = outsideWrites;
UI.prototype.setOutsideState.call(mockUi, false, false);
assert.equal(outsideWrites, writesAfterDisabled, 'repeated disabled frames perform zero DOM writes');

UI.prototype.setOutsideState.call(mockUi, true, false, '');
assert.equal(mockOutsideBtn.disabled, false, 'walking aboard the Shearwater enables Outside View');
assert.equal(mockOutsideBtn.textContent, 'Outside view');
assert.equal(mockOutsideBtn.title, '', 'enabled state clears disabled title tooltip');
assert.equal(mockOutsideHint.hidden, true, 'enabled state hides inline hint');

UI.prototype.setOutsideState.call(mockUi, true, true, '');
assert.equal(mockOutsideBtn.disabled, false);
assert.equal(mockOutsideBtn.textContent, 'Back inside', 'active Outside View switches label to Back inside');
assert.equal(mockOutsideHint.hidden, true);

UI.prototype.setOutsideState.call(mockUi, false, false, 'Available while walking aboard the Shearwater.');
assert.equal(mockOutsideBtn.disabled, true, 'leaving the Shearwater re-disables Outside View');
assert.equal(mockOutsideHint.hidden, false, 'leaving the Shearwater re-shows inline hint');

console.log('skills: 3-branch skill tree, XP leveling, modifiers & respec passed');
