// The Pyodide release bridge-core runs on, and the packages it and the brick libraries need from it.
// Pyodide itself comes from the npm package pyodide@314.0.7, whose integrity
// package-lock.json pins. Its packages, such as numpy, aren't in the npm package: fetch.ts takes
// them from the release on GitHub into PACKAGE_DIR, and every load checks them against the
// release's pyodide-lock.json.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Lockfile, LockfilePackage } from 'pyodide';

/** The release on Python 3.14. The npm package must be the same one. */
export const PYODIDE_VERSION = '314.0.7';

/** The full release, with every package (about 340 MB). */
export const RELEASE = {
  url: `https://github.com/pyodide/pyodide/releases/download/${PYODIDE_VERSION}/pyodide-${PYODIDE_VERSION}.tar.bz2`,
  sha256: '192b5864e6e6d30ab074861af800cb8b4acb0998ef0f9342c3367448aeb86645',
};

/** bridge-core's dependencies (common/workers/py/pyproject.toml), in Pyodide's own builds. */
export const BRIDGE_CORE_PACKAGES = ['numpy', 'pandas', 'protobuf'];

/** What bridge-core's tests need besides: Pyodide has a build of pytest. */
export const TEST_PACKAGES = ['pytest'];

/**
 * What the brick libraries' runner (library.ts) needs besides: micropip, which installs a library's
 * wheel, and the Pyodide builds of the dependencies that the default library's Python libraries
 * name, other than bridge-core's. networkx comes with matplotlib, as the lock says.
 * The examples' SQLite bricks need no package: Pyodide 314's standard library has sqlite3.
 */
export const LIBRARY_PACKAGES = ['cachetools', 'micropip', 'networkx', 'pyarrow', 'python-calamine', 'requests', 'scipy', 'tzdata'];

/**
 * The data analytics, statistics and ML libraries that the single-user edition's Python offers
 * bricks besides, which load when a brick imports them: statsmodels and scikit-learn. No
 * visualisation, which the widgets do, and no PDF.
 */
export const ANALYTICS_PACKAGES = ['scikit-learn', 'statsmodels'];

/** A dependency Pyodide has no build of, which the runner builds a wheel of from its sdist on PyPI. */
export interface Sdist {
  name: string;
  version: string;
  /** The sdist's SHA-256, as PyPI lists it. pip checks it with --require-hashes. */
  sha256: string;
}

/** The libraries' dependencies that Pyodide lacks, each a pure-Python wheel built from its sdist. */
export const SDISTS: Sdist[] = [
  { name: 'ta', version: '0.11.0', sha256: 'de86af43418420bd6b088a2ea9b95483071bf453c522a8441bc2f12bcf8493fd' },
];

/** Where fetch.ts puts the packages, and where Pyodide loads them from: .pyodide/, in this package. */
export const PACKAGE_DIR = fileURLToPath(new URL('../.pyodide/', import.meta.url));

/** The npm package's pyodide-lock.json, which lists every package of the release with its SHA-256. */
export function lockFile(): Lockfile {
  const path = createRequire(import.meta.url).resolve('pyodide/pyodide-lock.json');
  return JSON.parse(readFileSync(path, 'utf8')) as Lockfile;
}

/** The lock entries for `names` and everything they depend on, by name. */
export function withDependencies(lock: Lockfile, names: string[]): LockfilePackage[] {
  const found = new Map<string, LockfilePackage>();
  const add = (name: string) => {
    if (found.has(name)) {
      return;
    }
    const entry = lock.packages[name];
    if (!entry) {
      throw new Error(`Pyodide has no package ${name}`);
    }
    found.set(name, entry);
    entry.depends.forEach(add);
  };
  names.forEach(add);
  return [...found.keys()].sort().map((name) => found.get(name)!);
}

export async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

/** The files of `packages` that `dir` lacks, or holds with another SHA-256 than the lock's. */
export async function missingFiles(dir: string, packages: LockfilePackage[]): Promise<string[]> {
  const missing = [];
  for (const { file_name: file, sha256: expected } of packages) {
    const path = join(dir, file);
    if (!existsSync(path) || (await sha256(path)) !== expected) {
      missing.push(file);
    }
  }
  return missing;
}
