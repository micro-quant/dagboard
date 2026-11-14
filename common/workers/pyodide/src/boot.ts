// Boots Pyodide in Node with bridge-core (common/workers/py) ready to import, as a CPython host
// readies it (common/workers/py/README.md): its packages loaded, bridge_core and the generated
// *_pb2 modules (common/contracts/shared/py) on sys.path, and the time zone UTC.

import { fileURLToPath } from 'node:url';
import { loadPyodide, type PyodideAPI } from 'pyodide';
import { BRIDGE_CORE_PACKAGES, lockFile, missingFiles, PACKAGE_DIR, withDependencies } from './packages.ts';

/** common/, on this machine and in Pyodide: it is mounted at the same path, so paths are the same in both. */
export const COMMON = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');

/** The folders a host puts on sys.path for bridge_core. */
export const BRIDGE_CORE_PATH = [`${COMMON}/workers/py`, `${COMMON}/contracts/shared/py`];

interface BridgeCoreOptions {
  /** Pyodide packages to load besides bridge-core's, such as TEST_PACKAGES. */
  packages?: string[];
  /** Where the packages are. Default: PACKAGE_DIR, which fetch.ts fills. Nothing is downloaded. */
  packageDir?: string;
  /** Python's stdout and stderr, a line at a time. Default: dropped. */
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

/**
 * Starts Pyodide with bridge_core importable. It sets this process's time zone to UTC, so that
 * bricks run in UTC as on the servers: the encoder sends a naive time, such as datetime.now()'s,
 * as UTC. Pyodide takes the zone from Node when Python starts, and its time module has no tzset
 * to change it afterwards.
 */
export async function loadBridgeCore(options: BridgeCoreOptions = {}): Promise<PyodideAPI> {
  const names = [...BRIDGE_CORE_PACKAGES, ...(options.packages ?? [])];
  const packageDir = options.packageDir ?? PACKAGE_DIR;
  const missing = await missingFiles(packageDir, withDependencies(lockFile(), names));
  if (missing.length > 0) {
    throw new Error(`${packageDir} lacks Pyodide's ${missing.join(', ')}: run npm run fetch --workspace @microquant/bridge-core-pyodide`);
  }
  process.env.TZ = 'UTC';
  const py = await loadPyodide({
    // with no CDN to fall back on, a package that isn't there fails to load
    packageBaseUrl: packageDir,
    env: { TZ: 'UTC', PYTHONDONTWRITEBYTECODE: '1' },
    stdout: options.stdout ?? (() => {}),
    stderr: options.stderr ?? (() => {}),
  });
  const errors: string[] = [];
  await py.loadPackage(names, { messageCallback: () => {}, errorCallback: (e) => errors.push(e) });
  if (errors.length > 0) {
    throw new Error(`Pyodide couldn't load ${names.join(', ')}: ${errors.join('; ')}`);
  }
  py.FS.mkdirTree(COMMON);
  py.mountNodeFS(COMMON, COMMON);
  py.runPython(`
import sys, time
if time.timezone or time.altzone:
    raise RuntimeError("bricks run in UTC, as on the servers, and this Python is in %s" % (time.tzname,))
sys.path[:0] = ${JSON.stringify(BRIDGE_CORE_PATH)}
`);
  return py;
}

/** Writes Python's stdout and stderr to this process's, byte for byte, as Python writes them. */
export function writeThrough(py: PyodideAPI): void {
  const write = (out: NodeJS.WriteStream) => ({ write: (buffer: Uint8Array) => (out.write(buffer), buffer.length) });
  py.setStdout(write(process.stdout));
  py.setStderr(write(process.stderr));
}

/** The versions Pyodide runs bridge_core with, for a log. */
export function versions(py: PyodideAPI): string {
  return py.runPython(`
import sys, numpy, pandas, google.protobuf
f"Python {sys.version.split()[0]}, numpy {numpy.__version__}, pandas {pandas.__version__}, protobuf {google.protobuf.__version__}"
`) as string;
}
