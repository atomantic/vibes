// The project layout in docs/DEVELOPMENT.md must list every src/ module once.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const doc = readFileSync(new URL('../docs/DEVELOPMENT.md', import.meta.url), 'utf8');
const layout = doc.slice(doc.indexOf('## Project layout'), doc.indexOf('## Models'));
const listed = [...layout.matchAll(/^src\/([\w-]+\.js)\s/gm)].map((m) => m[1]).sort();
const modules = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js')).sort();

assert.deepEqual(listed, modules, 'docs/DEVELOPMENT.md "Project layout" lists each src/*.js file exactly once');
console.log(`moduleMap: ${modules.length} modules listed`);
