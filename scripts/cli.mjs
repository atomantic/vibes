// Shared zero-dependency CLI helpers for repository scripts.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function isMainEntry(argv1, metaUrl) {
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return realpathSync(argv1) === realpathSync(selfPath);
  } catch {
    return resolve(argv1) === selfPath;
  }
}

export function parseFlagArgs(argv, spec) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!Object.hasOwn(spec, arg) || i + 1 >= argv.length) {
      throw new Error(`Unknown argument: ${arg}`);
    }
    const entry = spec[arg];
    const raw = argv[++i];
    if (typeof entry === 'string') {
      opts[entry] = raw;
    } else {
      opts[entry.key] = entry.parse ? entry.parse(raw) : raw;
    }
  }
  return opts;
}
