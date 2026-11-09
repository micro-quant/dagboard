// Runs this package's Python tests under Pyodide in Node: the library runner's (test/*_test.py, of
// library_plugin.py), then bridge-core's (common/workers/py/tests), with the config they run with
// in CPython (pyproject.toml). The tests that start processes skip themselves there.
//   npm run test:pyodide --workspace @microquant/bridge-core-pyodide [-- <pytest options>]
// The options go to bridge-core's run. It exits with 1 when either run fails.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { BRIDGE_CORE_PATH, loadBridgeCore, versions } from './boot.ts';
import { PLUGIN_DIR } from './library.ts';
import { TEST_PACKAGES } from './packages.ts';

/** The library runner's tests, which need requests and pytest's pytester besides. */
const RUNNER_TESTS = {
  folder: fileURLToPath(new URL('../test', import.meta.url)),
  packages: [...TEST_PACKAGES, 'requests'],
  path: [PLUGIN_DIR],
  args: ['-p', 'pytester'],
};

interface TestRun {
  /** The folder pytest runs in. Default: bridge-core's, common/workers/py. */
  folder?: string;
  /** The Pyodide packages to load besides bridge-core's. Default: TEST_PACKAGES. */
  packages?: string[];
  /** Folders to add to sys.path. */
  path?: string[];
}

/** Runs pytest with `args` in `run.folder`, and resolves to its exit code. */
async function runTests(args: string[], run: TestRun = {}): Promise<number> {
  const py = await loadBridgeCore({ packages: run.packages ?? TEST_PACKAGES });
  const write = (out: NodeJS.WriteStream) => ({ write: (buffer: Uint8Array) => (out.write(buffer), buffer.length) });
  py.setStdout(write(process.stdout));
  py.setStderr(write(process.stderr));
  console.log(`Pyodide ${py.version}: ${versions(py)}`);
  // No .pytest_cache, which the CPython runs keep in the same folder
  return py.runPython(`
import os, sys, pytest
os.chdir(${JSON.stringify(run.folder ?? BRIDGE_CORE_PATH[0])})
sys.path += ${JSON.stringify(run.path ?? [])}
int(pytest.main(["-p", "no:cacheprovider", *${JSON.stringify(args)}]))
`) as number;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const runner = await runTests(RUNNER_TESTS.args, RUNNER_TESTS);
    const bridgeCore = await runTests(process.argv.slice(2));
    process.exitCode = runner || bridgeCore;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
