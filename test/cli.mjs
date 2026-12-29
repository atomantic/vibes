import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainEntry, parseFlagArgs } from '../scripts/cli.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'solistation-cli-test-'));
try {
  const realFile = join(tmp, 'entry.mjs');
  const otherFile = join(tmp, 'other.mjs');
  const linkFile = join(tmp, 'entry-link.mjs');
  writeFileSync(realFile, '// test entry\n', 'utf8');
  writeFileSync(otherFile, '// other entry\n', 'utf8');
  symlinkSync(realFile, linkFile);

  const realUrl = pathToFileURL(realFile).href;
  const linkUrl = pathToFileURL(linkFile).href;

  // isMainEntry: matching path, symlinked paths, missing argv1, non-matching path
  assert.equal(isMainEntry(realFile, realUrl), true);
  assert.equal(isMainEntry(linkFile, realUrl), true);
  assert.equal(isMainEntry(realFile, linkUrl), true);
  assert.equal(isMainEntry('', realUrl), false);
  assert.equal(isMainEntry(undefined, realUrl), false);
  assert.equal(isMainEntry(null, realUrl), false);
  assert.equal(isMainEntry(otherFile, realUrl), false);

  // isMainEntry: fallback to resolve(argv1) === selfPath when realpathSync throws
  const ghostPath = join(tmp, 'nonexistent.mjs');
  const ghostUrl = pathToFileURL(ghostPath).href;
  const ghostRel = relative(process.cwd(), ghostPath);
  assert.equal(isMainEntry(ghostPath, ghostUrl), true);
  assert.equal(isMainEntry(ghostRel, ghostUrl), true);
  assert.equal(isMainEntry(join(tmp, 'other-nonexistent.mjs'), ghostUrl), false);

  // parseFlagArgs: string flags, numeric transforms, defaults, and duplicate flags
  const spec = {
    '--url': 'url',
    '--sha': 'sha',
    '--count': { key: 'count', parse: Number },
    '--label': { key: 'label' },
  };
  assert.deepEqual(parseFlagArgs([], spec), {});
  assert.deepEqual(
    parseFlagArgs(['--url', 'https://example.com', '--sha', 'abcdef123456', '--count', '5', '--label', 'prod'], spec),
    { url: 'https://example.com', sha: 'abcdef123456', count: 5, label: 'prod' },
  );
  assert.deepEqual(
    parseFlagArgs(['--sha', 'first', '--sha', 'second'], spec),
    { sha: 'second' },
  );

  // parseFlagArgs: missing trailing value and unknown flags
  assert.throws(
    () => parseFlagArgs(['--sha'], spec),
    { message: 'Unknown argument: --sha' },
  );
  assert.throws(
    () => parseFlagArgs(['--url', 'https://example.com', '--count'], spec),
    { message: 'Unknown argument: --count' },
  );
  assert.throws(
    () => parseFlagArgs(['--unknown', 'val'], spec),
    { message: 'Unknown argument: --unknown' },
  );
  assert.throws(
    () => parseFlagArgs(['toString', 'val'], spec),
    { message: 'Unknown argument: toString' },
  );
  assert.throws(
    () => parseFlagArgs(['__proto__', 'val'], spec),
    { message: 'Unknown argument: __proto__' },
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log('cli: all checks passed');
