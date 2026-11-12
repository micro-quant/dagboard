// What the Pyodide host's assets are built from: bridge-core, the package lists, and this package's
// module and build. build/assets.ts records a hash of them for the folder it builds, in .build/,
// and npm run su (singleuser/dev) builds the assets again when the hash it finds differs, so a local
// run never serves assets older than the code. They hold no brick library, so the libraries aren't
// among them. It needs only Node's own modules: npm run su reads it by its path, before the
// workspace is installed.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url)).replace(/\/$/, '');

/** The folders and files the assets are built from, from the repository root. */
export const INPUTS = [
  'common/workers/py',
  'common/contracts/shared/py',
  'common/workers/pyodide/src',
  'common/workers/pyodide/package.json',
  'singleuser/workers/pyodide-host/py',
  'singleuser/workers/pyodide-host/build',
  'singleuser/workers/pyodide-host/package.json',
];

/** What a walk of the inputs skips: hidden files and folders, such as a venv, and what builds and tools leave. */
const SKIPPED = /^(\..*|__pycache__|build|dist|node_modules|.*\.egg-info)$/;

/** Where build/assets.ts records the hash it built each folder from. */
const RECORD = join(ROOT, 'singleuser/workers/pyodide-host/.build/built.json');

// The files under `path` in `root`, sorted
function files(root: string, path: string): string[] {
  const full = join(root, path);
  if (!existsSync(full)) {
    return [];
  }
  if (!statSync(full).isDirectory()) {
    return [path];
  }
  return readdirSync(full, { withFileTypes: true })
    .filter((entry) => !SKIPPED.test(entry.name))
    .flatMap((entry) => files(root, `${path}/${entry.name}`))
    .sort();
}

/** A SHA-256 over the paths and contents of the files in `inputs`, from `root`. */
export function inputsHash(inputs: string[] = INPUTS, root = ROOT): string {
  const hash = createHash('sha256');
  for (const file of inputs.flatMap((path) => files(root, path))) {
    hash.update(`${file}\0`).update(readFileSync(join(root, file))).update('\0');
  }
  return hash.digest('hex');
}

function read(record: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(record, 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

/** Records in `record` that the assets in `out` are built from inputs with `hash`. */
export function recordBuilt(out: string, hash: string, record = RECORD): void {
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, `${JSON.stringify({ ...read(record), [resolve(out)]: hash }, null, 2)}\n`);
}

/** The hash the assets in `out` were built from, or undefined when no build recorded one in `record`. */
export function builtHash(out: string, record = RECORD): string | undefined {
  return read(record)[resolve(out)];
}
