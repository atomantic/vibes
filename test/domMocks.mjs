// Pure-Node unit tests for shared DOM mock helpers in test/helpers.mjs.
import assert from 'node:assert/strict';
import { MockClassList, MockElement } from './helpers.mjs';

// 1. MockClassList: variadic add/remove, contains, boolean-returning toggle
{
  const list = new MockClassList();
  list.add('alpha', 'beta', 'gamma');
  assert.equal(list.contains('alpha'), true);
  assert.equal(list.contains('beta'), true);
  assert.equal(list.contains('gamma'), true);

  list.remove('alpha', 'gamma');
  assert.equal(list.contains('alpha'), false);
  assert.equal(list.contains('beta'), true);
  assert.equal(list.contains('gamma'), false);

  assert.strictEqual(list.toggle('beta'), false);
  assert.equal(list.contains('beta'), false);
  assert.strictEqual(list.toggle('beta'), true);
  assert.equal(list.contains('beta'), true);

  assert.strictEqual(list.toggle('beta', true), true);
  assert.equal(list.contains('beta'), true);
  assert.strictEqual(list.toggle('beta', false), false);
  assert.equal(list.contains('beta'), false);
  assert.strictEqual(list.toggle('forced', 1), true);
  assert.strictEqual(list.toggle('forced', 0), false);
}

// 2. MockElement: properties, attributes, children/parent links, events, and stubs
{
  const root = new MockElement('div', 'root');
  const btn = new MockElement('button', 'btn');
  const input = new MockElement('input', 'vol', { type: 'range', hidden: true });

  assert.equal(root.tagName, 'DIV');
  assert.equal(root.id, 'root');
  assert.equal(root.hidden, false);
  assert.equal(root.tabIndex, -1);
  assert.equal(btn.tabIndex, 0);
  assert.equal(input.type, 'range');
  assert.equal(input.hidden, true);
  assert.equal(input.checkVisibility(), false);

  // Attributes
  assert.equal(btn.hasAttribute('aria-pressed'), false);
  assert.equal(btn.getAttribute('aria-pressed'), null);
  btn.setAttribute('aria-pressed', true);
  assert.equal(btn.hasAttribute('aria-pressed'), true);
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  btn.removeAttribute('aria-pressed');
  assert.equal(btn.hasAttribute('aria-pressed'), false);

  // Children & parent links
  assert.equal(root.firstChild, null);
  assert.equal(root.lastChild, null);
  assert.equal(root.firstElementChild, null);
  assert.equal(root.childElementCount, 0);

  root.appendChild(btn);
  root.appendChild(input);
  assert.equal(btn.parent, root);
  assert.equal(input.parent, root);
  assert.equal(root.firstChild, btn);
  assert.equal(root.firstElementChild, btn);
  assert.equal(root.lastChild, input);
  assert.equal(root.childElementCount, 2);
  assert.equal(root.contains(btn), true);
  assert.equal(root.contains(root), true);

  btn.remove();
  assert.equal(btn.parent, null);
  assert.equal(root.childElementCount, 1);
  assert.equal(root.firstChild, input);
  assert.equal(root.contains(btn), false);

  // Event listeners, dispatch, and click
  const events = [];
  btn.addEventListener('click', (ev) => events.push({ type: 'click', detail: ev.detail, target: ev.currentTarget }));
  btn.addEventListener('pointerdown', (ev) => events.push({ type: 'pointerdown', id: ev.pointerId, hasPrevent: typeof ev.preventDefault === 'function' }));
  btn.click();
  btn.dispatch('pointerdown', { pointerId: 7 });
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { type: 'click', detail: 1, target: btn });
  assert.deepEqual(events[1], { type: 'pointerdown', id: 7, hasPrevent: true });

  // Focus & query stubs
  const prevDoc = globalThis.document;
  globalThis.document = { activeElement: null };
  try {
    btn.focus();
    assert.equal(globalThis.document.activeElement, btn);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
  assert.equal(root.querySelector('.missing'), null);
  assert.deepEqual(root.querySelectorAll('.missing'), []);
  assert.deepEqual(root.getBoundingClientRect(), { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
}

// 3. Subclassing MockElement does not trigger property setters during construction
{
  let hiddenSets = 0;
  let textSets = 0;
  class SubEl extends MockElement {
    get hidden() { return super.hidden; }
    set hidden(v) { hiddenSets++; super.hidden = v; }
    get textContent() { return super.textContent; }
    set textContent(v) { textSets++; super.textContent = v; }
  }
  const el = new SubEl('span', 's', { hidden: true });
  assert.equal(el.hidden, true);
  assert.equal(hiddenSets, 0);
  assert.equal(textSets, 0);
  el.hidden = false;
  el.textContent = 'ok';
  assert.equal(hiddenSets, 1);
  assert.equal(textSets, 1);
}

console.log('domMocks: shared MockClassList and MockElement checks passed');
