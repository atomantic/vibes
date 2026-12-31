// Node test for the story: what is said and when (src/story.js, src/comms.js),
// where PIP-1 leads (src/companion.js), and the finale's view (src/dawn.js).
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();

const story = await import('../src/story.js');
const { Codex } = await import('../src/codex.js');
const { CHANNELS } = await import('../src/lastLight.js');
const { LOCKERS } = await import('../src/gearSites.js');
const { CHAPTERS } = await import('../src/missions.js');
const { keyText } = await import('../src/touchText.js');

// --- the lines -----------------------------------------------------------------
const lines = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(lines) : []);
const all = lines(story);
assert.ok(all.length > 60, `${all.length} lines`);
for (const line of all) {
  assert.ok(line.length <= 140, `short enough for a caption on a phone: ${line}`);
  assert.ok(!/'|"|--|—/.test(line), `typographic quotes, no dashes: ${line}`);
  assert.ok(!/\[[A-Z?]\]|\b(press|click|tap|key)\b/i.test(line), `the prompts name the buttons, people don't: ${line}`);
  assert.equal(keyText(line), line, `nothing in it reads as a key: ${line}`);
}
const tasks = CHAPTERS.flatMap((c) => c.tasks);
for (const { id, short } of tasks) {
  assert.ok(story.NEXT[id], `${id} is introduced`);
  assert.ok(short && short.length <= 34, `${id} has a goal that fits on a phone: ${short}`);
}
for (const id of [...Object.keys(story.NEXT), ...Object.keys(story.AGAIN)]) assert.ok(tasks.some((t) => t.id === id), `${id} is a task`);
assert.deepEqual(Object.keys(story.CREW_TALK).sort(), Object.keys(story.ASLEEP).sort(), 'the crew who sleep are the crew who wake');
assert.deepEqual(Object.keys(story.REUNION).sort(), Object.keys(story.ASLEEP).sort(), 'each sleeper remembers a visit');
assert.deepEqual(Object.keys(story.FOUND).sort(), LOCKERS.map((c) => c.gear).sort(), 'each locker has a tip');

// --- captions ------------------------------------------------------------------
class El {
  constructor() { this.hidden = true; this.textContent = ''; this.dataset = {}; this.on = new Set(); this.kids = {}; this.offsetWidth = 1; }
  get classList() { return { add: (c) => this.on.add(c), remove: (c) => this.on.delete(c), contains: (c) => this.on.has(c) }; }
  get children() { return [this.querySelector('k'), this.querySelector('h'), this.querySelector('p')]; }
  querySelector(q) { return this.kids[q] ??= new El(); }
}
const els = {};
globalThis.document = { getElementById: (id) => (els[id] ??= new El()) };
const { Comms } = await import('../src/comms.js');

const heard = [];
const comms = new Comms({ voice: (line, first) => first && heard.push(line.text) });
const run = (sec) => { for (let t = 0; t < sec; t += 0.05) comms.update(0.05); };
const box = els.caption, text = () => box.querySelector('.said').textContent + box.querySelector('.rest').textContent;

comms.say('One thing at a time.', { who: 'PIP-1' });
comms.say('Then the other.', { who: 'PIP-1' });
run(0.1);
assert.ok(box.on.has('show') && text() === 'One thing at a time.', 'the first line is up');
assert.ok(box.querySelector('.rest').textContent, 'and still being typed');
assert.equal(els.captionLive.textContent, 'PIP-1: One thing at a time.', 'a screen reader gets it whole');
run(3);
assert.equal(text(), 'Then the other.');
run(4);
assert.ok(!box.on.has('show') && box.hidden && comms.done(), 'the box goes when there is nothing more to say');
assert.deepEqual(heard, ['One thing at a time.', 'Then the other.']);

comms.say('Old news.', { topic: 'task', wait: 1 });
comms.say('New news.', { topic: 'task', wait: 1 });
run(1.5);
assert.equal(comms.line.text, 'New news.', 'a newer line on a topic replaces one that is waiting');
comms.say('Newer still.', { topic: 'task', wait: 0.5 });
run(0.3);
assert.ok(!comms.line && !box.on.has('show'), 'and clears the caption when cutting short one that is being said');
run(0.4);
assert.equal(comms.line.text, 'Newer still.');
comms.say('Listen!', { now: true });
run(0.1);
assert.equal(comms.line.text, 'Listen!', 'and an urgent one cuts in');

comms.clear();
let need = true;
comms.say('Mind the step.', { wait: 0.5, still: () => need });
need = false;
run(1);
assert.equal(comms.line, null, 'a line nobody needs any more is not said');

comms.say('A briefing.', { topic: 'task' });
run(0.1);
comms.say('Incoming!', { front: true });
run(0.1);
assert.equal(comms.line.text, 'Incoming!');
assert.equal(comms.queue[0].text, 'A briefing.', 'an interrupted objective can resume');
comms.say('Already there.', { topic: 'task' });
comms.say('Too late.', { still: () => false });
run(8);
assert.ok(!box.on.has('show') && box.hidden, 'an expired follow-up does not leave the caption overlay active');
assert.equal(heard.filter((t) => t === 'A briefing.').length, 1, 'a superseded briefing stays retired');

comms.announce('CHAPTER 1', 'Title', 'Text');
comms.say('After you.');
assert.ok(!els.chapterCard.hidden && els.chapterCard.on.has('show'));
run(4);
assert.equal(comms.line, null, 'talk waits for the chapter card');
run(2);
assert.ok(els.chapterCard.hidden && comms.line.text === 'After you.', 'which goes by itself');
comms.announce('CHAPTER 2', 'Title', 'Text');
comms.say('Half a', { now: true });
run(0.1);
assert.equal(comms.line.text, 'Half a', 'an urgent line does not wait');
comms.reset();
assert.ok(els.chapterCard.hidden && !comms.line && !box.on.has('show'), 'a reset clears the screen');

// --- the way PIP-1 shows ---------------------------------------------------------
const { Companion, progress, pointAt } = await import('../src/companion.js');
const path = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }];
assert.equal(progress(path, { x: 4, z: 1 }), 4);
assert.equal(progress(path, { x: 11, z: 6 }), 16);
assert.equal(progress(path, { x: -5, z: 0 }), 0);
const at = pointAt(path.map((p) => ({ ...p, y: 2 })), 13);
assert.deepEqual([at.x, at.z], [10, 3]);

const sent = [];
const pip = new Companion({ life: { drones: [{ worldPos: { distanceTo: () => 1 } }], sendPip: (goal) => sent.push(goal?.clone() ?? null) }, comms, met: () => pip.friend });
assert.equal(pip.name, story.STRANGER, 'no name before hello');
pip.next('t_drone', { quiet: true });
pip.update({ x: 0, y: 0, z: 5 }, 'bay');
const hello = sent.at(-1);
assert.ok(hello.x > 0.62 && hello.y > 1.9, 'PIP appears above and to the right of the shoulder camera sight line');
assert.ok(Math.hypot(hello.x, hello.y + 0.07 - 1.65) < 1.2, 'greeting stays inside the first-person reticle tolerance through the hover cycle');
pip.friend = true;
assert.equal(pip.name, 'PIP-1');
pip.next('t_holo', { quiet: true });
pip.update({ x: 0, y: 0, z: 2 }, 'bay');
assert.ok(pip.busy && sent.at(-1).x < 0, 'leads off towards the pod');
const early = sent.at(-1).x;
pip.update({ x: -6, y: 0, z: 1.4 }, 'hallway');
assert.ok(sent.at(-1).x < early, 'keeping ahead');
pip.update({ x: 0, y: 0, z: -40 }, 'outdoors');
assert.ok(!pip.busy && sent.at(-1) === null, 'and goes home once the surveyor is outside');

// Reactive suit-radio transmissions fire once and queue 2-beat PIP-1 + GULL-3 exchanges.
comms.clear();
assert.equal(pip.react('vespera'), true, 'first vespera reaction queues beats');
assert.equal(pip.react('vespera'), false, 'second vespera reaction is deduplicated');
assert.equal(comms.queue.length, 2, 'vespera queues both GULL-3 and PIP-1 beats');
assert.equal(comms.queue[0].kind, 'gull');
assert.equal(comms.queue[1].kind, 'pip');
comms.clear();

// The first two cabin records draw a different connection in each pairing.
// Re-reading one plays only its archival excerpt, never another deduction.
mockLocalStorage();
const partner = (codex) => new Companion({ comms, codex, met: () => true });
const cabins = Object.keys(story.LOG_EXCERPTS);
const replies = new Set();
for (const first of cabins) for (const second of cabins) {
  if (first === second) continue;
  const c = new Codex({ persist: false }), radio = partner(c);
  c.unlockLog('relay');
  c.unlockLog('storm');
  c.unlockLog(first);
  radio.readLog(first);
  assert.equal(comms.queue.length, 2, 'other archives do not displace the personal story');
  comms.clear();
  c.unlockLog(second);
  radio.readLog(second);
  radio.readLog(second);
  assert.equal(comms.queue.length, 1);
  assert.equal(comms.queue[0].text, story.PAIRS[[first, second].sort().join('+')]);
  replies.add(comms.queue[0].text);
  for (const id of cabins) {
    c.unlockLog(id);
    radio.readLog(id);
  }
  assert.deepEqual(comms.queue.map((q) => q.text), [story.ROLL_CALL], 'the fourth cabin resolves the thread');
  comms.clear();
}
assert.equal(replies.size, 6);

{
  let c = new Codex(), radio = partner(c);
  radio.lookIn('tenzin');
  radio.found('blaster');
  c.flush();
  comms.clear();
  c = new Codex();
  radio = partner(c);
  radio.found('blaster');
  assert.ok(comms.done(), 'a locker does not repeat on reload');
  const greeting = (id) => radio.reunion(id, ['hello'], ['achievement']);
  assert.deepEqual(greeting('tenzin'), [story.REUNION.tenzin, 'achievement', 'hello']);
  assert.deepEqual(greeting('vane'), ['achievement', 'hello']);
  c.reset();
  assert.deepEqual(greeting('tenzin'), ['achievement', 'hello'], 'a new expedition forgets the old visit');
}

for (const last of ['halcyon', 'vespera', 'observatory']) {
  const c = new Codex({ persist: false }), radio = partner(c);
  for (const id of ['halcyon', 'vespera', 'observatory'].filter((k) => k !== last).concat(last)) {
    comms.clear();
    c.unlockMilestone(id);
    assert.equal(radio.react(id), true);
  }
  assert.deepEqual(comms.queue.map((q) => q.text), story.RADIO.starChart.map(([, line]) => line));
  radio.next('t_finale');
  assert.equal(comms.queue.at(-1).text, story.FINAL_APPROACH.starChart);
}

for (const { id } of CHANNELS) {
  const c = new Codex({ persist: false }), radio = partner(c);
  c.unlockMilestone('overlord');
  c.dispatches.add('last-light');
  c.dispatches.add(id);
  radio.next('t_finale');
  assert.equal(comms.queue.at(-1).text, story.FINAL_APPROACH[id], 'PIP remembers the chosen beacon channel');
}

// The camera on the aurora lasts 14 seconds. Both voices must fit after
// the card, even if an old quest transmission is still in the queue.
comms.announce(...story.DAWN);
pip.finale();
run(14);
assert.deepEqual(heard.slice(-2), [story.DONE_GULL, story.DONE]);
assert.ok(comms.done());
pip.allMet();
run(10);
assert.deepEqual(heard.slice(-2), [story.ALL_MET, story.ALL_MET_TENZIN]);

// --- the finale from outside -------------------------------------------------------
globalThis.document.body = new El();
const { Dawn } = await import('../src/dawn.js');
const view = { mode: 'walk', outsideYaw: 0, outsidePitch: 0, outsideDist: 88, setMode(m) { this.mode = m; } };
const finale = { progress: 1 }, told = [], cinema = () => document.body.on.has('cinema');
const dawn = new Dawn({ controls: view, finale, on: { fade: (fn) => fn(), open: () => told.push('open'), done: () => told.push('done') } });
const watch = (sec) => { for (let t = 0; t < sec; t += 0.05) dawn.update(0.05); };
dawn.start();
assert.ok(dawn.running && view.mode === 'outside' && cinema() && finale.progress === 0, 'it opens outside, before the lights');
const high = view.outsidePitch;
watch(5);
const turned = view.outsideYaw += 1;
watch(0.05);
assert.ok(view.outsideYaw > turned && view.outsideYaw < turned + 0.05, 'the view drifts on from wherever the player turns it');
watch(12);
assert.ok(view.outsidePitch < high && view.mode === 'walk' && !dawn.running && !cinema(), 'it climbs to the lights and ends back inside');
dawn.start();
watch(1);
view.setMode('walk');
watch(0.1);
assert.deepEqual(told, ['open', 'done', 'open', 'done'], 'going in early ends it too');
dawn.start();
watch(1);
dawn.stop();
dawn.stop();
watch(1);
assert.ok(told.length === 6 && view.mode === 'walk' && !cinema(), 'and so does a fast travel, once');
console.log(`story: ${all.length} lines, the caption queue and the finale pass`);
