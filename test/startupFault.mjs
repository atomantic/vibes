// Static contract for the startup error card: the inline guard in index.html must sit
// before the module entry, and src/main.js must retire it as its first statement after imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

const guardAt = html.indexOf('window.addEventListener(\'error\', onStartupError, true)');
const moduleAt = html.indexOf('<script type="module" src="./src/main.js"></script>');
assert.ok(guardAt > 0, 'index.html registers the startup error listener in capture phase');
assert.ok(moduleAt > guardAt, 'the startup guard runs before the module entry script');
assert.match(html, /window\.__solistationStartupGuard = onStartupError;/, 'guard handler is exposed for main.js to remove');
for (const id of ['loading', 'faultTitle', 'faultMessage', 'faultReload', 'fault']) {
  assert.ok(html.includes(`getElementById('${id}')`), `guard uses #${id}`);
}

// Run the guard as the parser would, with no module tag in the document yet.
const guard = html.slice(html.lastIndexOf('<script>', guardAt) + '<script>'.length, html.indexOf('</script>', guardAt));
const shownFor = (target) => {
  const nodes = {};
  const node = (id) => (nodes[id] ??= { hidden: id === 'fault', addEventListener() {} });
  let listener;
  const window = { addEventListener: (_type, f) => { listener = f; } };
  const document = { getElementById: node, querySelector: () => null };
  vm.runInNewContext(guard, { window, document, location: {} });
  listener({ target: target === 'window' ? window : target });
  return !node('fault').hidden;
};
assert.ok(shownFor({ tagName: 'SCRIPT', type: 'module' }), 'a module that fails to download shows the card');
assert.ok(shownFor('window'), 'a module that fails to link shows the card');
assert.ok(!shownFor({ tagName: 'IMG' }), 'an unrelated resource error does not');

const lastImport = main.lastIndexOf('\nimport ');
const removeAt = main.indexOf("window.removeEventListener('error', window.__solistationStartupGuard, true);");
assert.ok(removeAt > lastImport, 'main.js removes the guard after its imports');
assert.ok(main.slice(lastImport, removeAt).split('\n').slice(1).every((l) => l.trim() === '' || l.startsWith('//') || l.startsWith('import ')),
  'main.js removes the guard before any other statement');

console.log('startupFault tests passed');
