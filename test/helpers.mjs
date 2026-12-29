// Shared test helpers for pure-Node unit tests: Three.js ESM loader
// registration, an in-memory globalThis.localStorage mock, and composable
// DOM mock primitives (MockClassList, MockElement).
import { register } from 'node:module';

let registered = false;

export function registerThreeLoader() {
  if (registered) return;
  registered = true;
  register('./three-loader.mjs', import.meta.url);
}

export function mockLocalStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

export class MockClassList {
  constructor() {
    this._set = new Set();
  }
  add(...names) {
    for (const n of names) {
      this._set.add(n);
    }
  }
  remove(...names) {
    for (const n of names) {
      this._set.delete(n);
    }
  }
  toggle(name, force) {
    const next = force === undefined ? !this._set.has(name) : Boolean(force);
    if (next) this._set.add(name);
    else this._set.delete(name);
    return next;
  }
  contains(name) {
    return this._set.has(name);
  }
}

export class MockElement {
  constructor(tag = 'div', id = '', { type = '', hidden = false } = {}) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.type = type;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.children = [];
    this.parent = null;
    this.classList = new MockClassList();
    this.dataset = {};
    this.style = {};
    this.isConnected = true;
    this.tabIndex = this.tagName === 'BUTTON' ? 0 : -1;
    this._hidden = Boolean(hidden);
    this._className = '';
    this._textContent = '';
    this._innerHTML = '';
    this._attrs = new Map();
    this._listeners = new Map();
  }
  get hidden() { return this._hidden; }
  set hidden(v) { this._hidden = Boolean(v); }
  get className() { return this._className; }
  set className(v) { this._className = String(v); }
  get textContent() { return this._textContent; }
  set textContent(v) { this._textContent = String(v); }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = String(v); }
  get offsetWidth() { return 1; }
  get firstChild() { return this.children[0] ?? null; }
  get lastChild() { return this.children[this.children.length - 1] ?? null; }
  get firstElementChild() { return this.children[0] ?? null; }
  get childElementCount() { return this.children.length; }
  appendChild(child) {
    if (child && typeof child === 'object') child.parent = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }
  setAttribute(k, v) { this._attrs.set(k, String(v)); }
  getAttribute(k) { return this._attrs.get(k) ?? null; }
  hasAttribute(k) { return this._attrs.has(k); }
  removeAttribute(k) { this._attrs.delete(k); }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this._listeners.get(type) ?? []) {
      fn({ preventDefault() {}, ...event });
    }
  }
  click() {
    this.dispatch('click', { detail: 1, currentTarget: this, stopPropagation() {} });
  }
  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }
  blur() {}
  contains(node) {
    return node === this || this.children.some((c) => c === node || c.contains?.(node));
  }
  matches() { return false; }
  closest() { return null; }
  checkVisibility() { return !this._hidden; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}
