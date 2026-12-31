import assert from 'node:assert/strict';

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = new Map();
    this.hidden = false;
    this.style = { setProperty() {} };
    this.parent = null;
    this.focusCalls = [];
    this.blurCalls = 0;
  }
  setAttribute() {}
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  querySelectorAll(selector) { return selector === 'button' ? this.children.filter((child) => child.tagName === 'BUTTON') : []; }
  get lastElementChild() { return this.children.at(-1); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  focus(options) { this.focusCalls.push(options); globalThis.document.activeElement = this; }
  blur() { this.blurCalls++; }
  closest(selector) { return selector === 'button' && this.tagName === 'BUTTON' ? this : null; }
  classList = { toggle() {} };
  set innerHTML(html) {
    this.children = [];
    if (this.className === 'frame-rack') {
      const count = [...html.matchAll(/<button\b/g)].length;
      for (let i = 0; i < count; i++) this.appendChild(new Element('button'));
      this.appendChild(new Element('div'));
    }
  }
}

const app = new Element();
const scene = new Element('canvas');
globalThis.document = {
  activeElement: scene,
  createElement: (tag) => new Element(tag),
  getElementById: (id) => id === 'app' ? app : id === 'scene' ? scene : null,
};
const { FrameRack } = await import('../src/frameRack.js');
const picked = [];
const rack = new FrameRack((frame) => { picked.push(frame.id); return true; });
const button = rack.buttons[0];

let prevented = 0;
rack.panel.dispatch('pointerdown', { button: 0, target: button, preventDefault() { prevented++; } });
assert.equal(prevented, 1, 'primary pointerdown prevents focus theft');
button.dispatch('click', { target: button });
assert.equal(picked.length, 1, 'native click still equips the frame');
assert.equal(rack.time, 0.65, 'native click keeps the rack open briefly');
rack.panel.dispatch('pointerdown', { button: 2, target: button, preventDefault() { prevented++; } });
assert.equal(prevented, 1, 'non-primary pointerdown is ignored');
button.hidden = true;
rack.panel.dispatch('pointerdown', { button: 0, target: button, preventDefault() { prevented++; } });
assert.equal(prevented, 1, 'hidden buttons are ignored');

button.hidden = false;
document.activeElement = button;
rack.hide();
assert.equal(button.blurCalls, 1, 'focused rack button is blurred on hide');
assert.equal(document.activeElement, scene, 'hide returns focus to the world canvas');
assert.deepEqual(scene.focusCalls.at(-1), { preventScroll: true });
