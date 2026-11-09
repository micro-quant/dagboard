// Puts the Pyodide packages that bridge-core, its tests and the brick libraries' runner need, and
// the single-user edition's analytics libraries, in .pyodide/ (packages.ts):
//   npm run fetch --workspace @microquant/bridge-core-pyodide
// It does nothing when they're all there with the lock's SHA-256. Otherwise it downloads the
// release from GitHub once, checks the tarball's SHA-256, unpacks only those packages (about
// 60 MB), and checks each against pyodide-lock.json. It needs curl, and tar with bzip2.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ANALYTICS_PACKAGES, BRIDGE_CORE_PACKAGES, LIBRARY_PACKAGES, lockFile, missingFiles, PACKAGE_DIR, RELEASE, sha256, TEST_PACKAGES,
  withDependencies,
} from './packages.ts';

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}

/** Fetches the packages unless `dir` has them all. Resolves to the files it unpacked. */
async function fetchPackages(dir: string = PACKAGE_DIR, log: (line: string) => void = console.error): Promise<string[]> {
  const packages = withDependencies(lockFile(), [...BRIDGE_CORE_PACKAGES, ...TEST_PACKAGES, ...LIBRARY_PACKAGES, ...ANALYTICS_PACKAGES]);
  const missing = await missingFiles(dir, packages);
  if (missing.length === 0) {
    log(`Pyodide's packages are in ${dir}`);
    return [];
  }
  const tmp = mkdtempSync(join(tmpdir(), 'pyodide-'));
  try {
    const tarball = join(tmp, 'pyodide.tar.bz2');
    log(`Downloading ${RELEASE.url}`);
    run('curl', ['-fsSL', '--retry', '4', '-o', tarball, RELEASE.url]);
    const actual = await sha256(tarball);
    if (actual !== RELEASE.sha256) {
      throw new Error(`${RELEASE.url} has SHA-256 ${actual}, not ${RELEASE.sha256}`);
    }
    mkdirSync(dir, { recursive: true });
    run('tar', ['-xjf', tarball, '-C', dir, '--strip-components=1', ...missing.map((file) => `pyodide/${file}`)]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const bad = await missingFiles(dir, packages);
  if (bad.length > 0) {
    throw new Error(`The release's ${bad.join(', ')} don't match pyodide-lock.json`);
  }
  log(`Unpacked ${missing.length} packages into ${dir}`);
  return missing;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await fetchPackages();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
