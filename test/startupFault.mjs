// Static contract for the startup error card: the inline guard in index.html must sit
// before the module entry, and src/main.js must retire it as its first statement after imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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

const lastImend = main.lastIndexOf('\nimport ');
const removeAt = main.indexOf("window.removeEventListener('error', window.__solistationStartupGuard, true);");
assert.ok(removeAt > lastImend, 'main.js removes the guard after its imports');
assert.ok(main.slice(lastImend, removeAt).split('\n').slice(1).every((l) => l.trim() === '' || l.startsWith('//') || l.startsWith('import ')),
  'main.js removes the guard before any other statement');

console.log('startupFault tests passed');
