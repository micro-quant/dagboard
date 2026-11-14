// Runs a brick library's tests and its brick metadata under Pyodide in Node, with the
// library installed as the single-user app installs it, and the ANALYTICS_PACKAGES its files
// import loaded, as the app loads them when a brick imports them:
//   npm run test:pyodide:library --workspace @microquant/bridge-core-pyodide -- <folder> --python <exe> [<pytest options>]
// <folder> holds the library: in format 3, its pyproject.toml and its package, whose wheel
// micropip installs; in a format-4 workspace, its settings.json and pyenv.json, with its package
// in logicbricks/python/<library>/, which goes on sys.path, as the app gives a worker a library's
// package, and pyenv.json's packages, which micropip installs. <exe> is a CPython with the
// library's requirements and protobuf, such as a venv of the library's requirements.txt: it builds
// the wheels, and describes the bricks for the comparison. Relative paths are from the folder npm
// was run in. It exits with pytest's exit code, or 1 when the brick metadata differs from CPython's.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Lockfile, PyodideAPI } from 'pyodide';
import { BRIDGE_CORE_PATH, COMMON, loadBridgeCore, versions, writeThrough } from './boot.ts';
import {
  ANALYTICS_PACKAGES, BRIDGE_CORE_PACKAGES, LIBRARY_PACKAGES, lockFile, missingFiles, PACKAGE_DIR, type Sdist, SDISTS, TEST_PACKAGES,
  withDependencies,
} from './packages.ts';
import { pyodideDependencies } from './pyproject.ts';
import { libraryLayout, pyenvRequirements, type LibraryLayout } from './workspace.ts';

const USAGE = 'Usage: npm run test:pyodide:library --workspace @microquant/bridge-core-pyodide -- <folder> --python <exe> [<pytest options>]';

/** Where library_plugin.py is, in Pyodide as on this machine: common/ is mounted at its own path. */
export const PLUGIN_DIR = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '');

interface LibraryArgs {
  folder: string;
  python: string;
  pytest: string[];
}

/** Reads `<folder> --python <exe> [<pytest options>]`, with relative paths from `cwd`. */
export function parseArgs(argv: string[], cwd: string): LibraryArgs {
  const args = [...argv];
  const at = args.indexOf('--python');
  const python = at < 0 ? undefined : args.splice(at, 2)[1];
  const folder = args.shift();
  if (!python || !folder || folder.startsWith('-')) {
    throw new Error(USAGE);
  }
  // A bare command name, such as python3, is looked up on PATH
  return { folder: resolve(cwd, folder), python: python.includes('/') ? resolve(cwd, python) : python, pytest: args };
}

/** The SDISTS that `pyproject`'s dependencies name for Pyodide. */
export function sdistsFor(pyproject: string, sdists: Sdist[] = SDISTS): Sdist[] {
  const names = new Set(pyodideDependencies(pyproject));
  return sdists.filter((sdist) => names.has(sdist.name));
}

/** The SDISTS that a library's layout names: format 3's pyproject.toml's dependencies, or format 4's pyenv.json's packages. */
export function sdistsOf(layout: LibraryLayout, sdists: Sdist[] = SDISTS): Sdist[] {
  if (layout.format === 3) {
    return sdistsFor(layout.pyproject, sdists);
  }
  const names = new Set(Object.keys(layout.pyenv.packages ?? {}));
  return sdists.filter((sdist) => names.has(sdist.name));
}

/** Makes Node's fetch fail at once, naming its URL. Pyodide's packages are loaded from files by then. */
export function blockFetch(): void {
  globalThis.fetch = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    throw new TypeError(`The Pyodide run is offline: fetch ${url}`);
  };
}

/** pip's command for a wheel of one project, without its dependencies, after `python`. */
const PIP_WHEEL = ['-m', 'pip', 'wheel', '--no-deps', '--quiet', '--disable-pip-version-check'];

function run(command: string, args: string[], env?: NodeJS.ProcessEnv): void {
  const result = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'], env: env ?? process.env });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}

/** Builds the library's wheel into `dir` with `python`'s pip, for format 3, and resolves to its path. */
function buildLibraryWheel(python: string, folder: string, dir: string): string {
  run(python, [...PIP_WHEEL, '-w', join(dir, 'library'), folder]);
  const wheels = readdirSync(join(dir, 'library'));
  if (wheels.length !== 1) {
    throw new Error(`pip wheel ${folder} made ${wheels.join(', ') || 'no wheel'}`);
  }
  return join(dir, 'library', wheels[0]!);
}

/** Builds the wheels of `sdists` into `dir` with `python`'s pip, checking each sdist's SHA-256, and resolves to their paths. */
function buildSdistWheels(python: string, sdists: Sdist[], dir: string): string[] {
  if (sdists.length === 0) {
    return [];
  }
  const requirements = join(dir, 'sdists.txt');
  writeFileSync(requirements, sdists.map((s) => `${s.name}==${s.version} --hash=sha256:${s.sha256}\n`).join(''));
  run(python, [
    ...PIP_WHEEL, '--require-hashes', '--no-binary', sdists.map((s) => s.name).join(','), '-w', join(dir, 'sdists'), '-r', requirements,
  ]);
  return readdirSync(join(dir, 'sdists')).filter((f) => f.endsWith('.whl')).map((f) => join(dir, 'sdists', f));
}

/** The library's brick metadata from `python -m bridge_core.library <folder> --browser`, in CPython. */
export function describeInCPython(python: string, folder: string, dir: string): string {
  const output = join(dir, 'bricks.json');
  const pythonPath = [...BRIDGE_CORE_PATH, process.env.PYTHONPATH].filter(Boolean).join(':');
  run(python, ['-m', 'bridge_core.library', folder, '--browser', '-o', output], {
    ...process.env, PYTHONPATH: pythonPath, PYTHONDONTWRITEBYTECODE: '1',
  });
  return readFileSync(output, 'utf8');
}

/** The library's Python files, its modules' and its tests', outside hidden folders and builds. */
export function pythonFiles(folder: string): string[] {
  const skipped = (part: string) => part.startsWith('.') || ['__pycache__', 'build', 'dist', 'node_modules'].includes(part);
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.py') && !path.split('/').some(skipped))
    .sort()
    .map((path) => join(folder, path));
}

/** The ANALYTICS_PACKAGES whose modules `imported` names, by the lock's list of each one's modules. */
export function analyticsPackages(imported: string[], lock: Lockfile = lockFile()): string[] {
  const modules = new Set(imported);
  return ANALYTICS_PACKAGES.filter((name) => lock.packages[name].imports.some((module) => modules.has(module)));
}

/**
 * Loads the ANALYTICS_PACKAGES that `files` import, which a library's dependencies leave to Pyodide
 * and the app loads when a brick imports them, and resolves to their names.
 */
async function loadAnalytics(py: PyodideAPI, files: string[]): Promise<string[]> {
  const { find_imports: findImports } = py.pyimport('pyodide.code');
  const names = analyticsPackages(files.flatMap((file) => findImports(readFileSync(file, 'utf8')).toJs() as string[]));
  const errors: string[] = [];
  await py.loadPackage(names, { messageCallback: () => {}, errorCallback: (e) => errors.push(e) });
  if (errors.length > 0) {
    throw new Error(`Pyodide couldn't load ${names.join(', ')}: ${errors.join('; ')}`);
  }
  return names;
}

/**
 * Installs `wheels` in order with micropip, then `requirements`, such as `numpy>=2.1.2`, from
 * Pyodide's lock and these wheels only.
 */
async function install(py: PyodideAPI, wheels: string[], requirements: string[] = []): Promise<string> {
  py.FS.mkdirTree('/tmp/wheels');
  const paths = wheels.map((wheel) => {
    const path = `/tmp/wheels/${wheel.split('/').pop()}`;
    py.FS.writeFile(path, readFileSync(wheel));
    return path;
  });
  // index_urls=[]: a dependency that neither the lock nor the wheels before it meet fails here
  return (await py.runPythonAsync(`
import micropip
before = set(micropip.list())
for path in ${JSON.stringify(paths)}:
    await micropip.install("emfs:" + path, index_urls=[])
if ${JSON.stringify(requirements)}:
    await micropip.install(${JSON.stringify(requirements)}, index_urls=[])
after = micropip.list()
", ".join(f"{name} {after[name].version}" for name in sorted(set(after) - before))
`)) as string;
}

/** A clock for the run's log: the seconds since it was made, such as `1.2 s`. */
function stopwatch(): () => string {
  const start = Date.now();
  return () => `${((Date.now() - start) / 1000).toFixed(1)} s`;
}

/** Throws, naming the command that fetches them, unless PACKAGE_DIR holds every package the run loads. */
async function checkPackages(): Promise<void> {
  const all = withDependencies(lockFile(), [...BRIDGE_CORE_PACKAGES, ...TEST_PACKAGES, ...LIBRARY_PACKAGES]);
  const missing = await missingFiles(PACKAGE_DIR, all);
  if (missing.length > 0) {
    throw new Error(`${PACKAGE_DIR} lacks Pyodide's ${missing.join(', ')}: run npm run fetch --workspace @microquant/bridge-core-pyodide`);
  }
}

/**
 * The run's work in CPython, in `dir`: the wheels micropip installs, the sdists' and then, in
 * format 3, the library's, and the brick metadata that Pyodide's must match.
 */
function prepareInCPython({ folder, python }: LibraryArgs, layout: LibraryLayout, dir: string): { wheels: string[]; expected: string } {
  const elapsed = stopwatch();
  const library = layout.format === 3 ? [buildLibraryWheel(python, folder, dir)] : [];
  const wheels = [...buildSdistWheels(python, sdistsOf(layout), dir), ...library];
  const expected = describeInCPython(python, folder, dir);
  console.log(`Built ${wheels.map((w) => w.split('/').pop()).join(', ') || 'no wheel'}, and described the bricks in CPython, in ${elapsed()}`);
  return { wheels, expected };
}

/**
 * Pyodide with bridge-core and the library, as the app gives a worker the library: in format 3,
 * its wheel; in format 4, its package's folder on sys.path, and pyenv.json's packages. It loads
 * the ANALYTICS_PACKAGES the library's files import too, and writes Python's output to this process's.
 */
async function startPyodide(folder: string, layout: LibraryLayout, wheels: string[]): Promise<PyodideAPI> {
  const elapsed = stopwatch();
  const py = await loadBridgeCore({ packages: [...TEST_PACKAGES, 'micropip'] });
  writeThrough(py);
  if (folder !== COMMON && !folder.startsWith(`${COMMON}/`)) {
    py.FS.mkdirTree(folder);
    py.mountNodeFS(folder, folder);
  }
  const installed = await install(py, wheels, layout.format === 4 ? pyenvRequirements(layout.pyenv) : []);
  if (layout.format === 4) {
    // The library's package, as a worker gets it from the app: its folder on sys.path
    py.runPython(`import sys\nsys.path.insert(0, ${JSON.stringify(layout.root)})`);
  }
  const analytics = await loadAnalytics(py, pythonFiles(folder));
  console.log(`Pyodide ${py.version}: ${versions(py)}. micropip installed ${installed || 'nothing'}${analytics.length > 0 ? `, and Pyodide loaded ${analytics.join(', ')}` : ''}, in ${elapsed()}`);
  return py;
}

/** Takes the run offline: Node's fetch, and requests, urllib and http.client in Python, fail at once, naming the URL. */
function goOffline(py: PyodideAPI): void {
  blockFetch();
  py.runPython(`
import sys
sys.path.append(${JSON.stringify(PLUGIN_DIR)})
import library_plugin
library_plugin.block_network()
`);
}

/**
 * Describes the library's bricks in Pyodide, compares them with CPython's `expected`, says how
 * they compare, and returns the diff, empty when they're the same but for floats in their last digits.
 */
function checkMetadata(py: PyodideAPI, folder: string, expected: string): string {
  const elapsed = stopwatch();
  py.globals.set('expected', expected);
  // The library's modules are removed from sys.modules afterwards, so the tests import them afresh
  const [diff, floats, worst] = JSON.parse(py.runPython(`
import json, sys
from bridge_core import library
described = library.describe(${JSON.stringify(folder)}, browser=True)
for name in [m for m in sys.modules if m == described["package"] or m.startswith(described["package"] + ".")]:
    del sys.modules[name]
json.dumps(library_plugin.compare_metadata(expected, library.to_json(described)))
`) as string) as [string, number, number];
  const bricks = (JSON.parse(expected) as { bricks: unknown[] }).bricks.length;
  if (diff) {
    console.log(`Brick metadata differs from CPython's:\n${diff}`);
  } else if (floats > 0) {
    console.log(`Brick metadata: ${bricks} bricks, the same as CPython's but for ${floats} floats in their last digits (at most ${worst.toExponential(1)} relative), in ${elapsed()}`);
  } else {
    console.log(`Brick metadata: ${bricks} bricks, the same bytes as CPython's, in ${elapsed()}`);
  }
  return diff;
}

/** Runs the library's tests with library_plugin.py as a plugin, and returns pytest's exit code. */
function runPytest(py: PyodideAPI, folder: string, pytest: string[]): number {
  const elapsed = stopwatch();
  // As python -m pytest in the folder, with no .pytest_cache and, from boot.ts, no bytecode
  const code = py.runPython(`
import os, sys, pytest
os.chdir(${JSON.stringify(folder)})
sys.path.insert(0, ${JSON.stringify(folder)})
int(pytest.main(["-p", "no:cacheprovider", "-rs", *${JSON.stringify(pytest)}], plugins=[library_plugin]))
`) as number;
  console.log(`pytest exited with ${code}, in ${elapsed()}`);
  return code;
}

/**
 * Runs the library's tests under Pyodide and compares its brick metadata with CPython's, and
 * resolves to the exit code: pytest's, or 1 when only the metadata differs.
 */
async function runLibrary(args: LibraryArgs): Promise<number> {
  await checkPackages();
  const layout = libraryLayout(args.folder);
  const tmp = mkdtempSync(join(tmpdir(), 'pyodide-library-'));
  try {
    const { wheels, expected } = prepareInCPython(args, layout, tmp);
    const py = await startPyodide(args.folder, layout, wheels);
    goOffline(py);
    // The metadata first, as CPython describes it in a process of its own, then the tests
    const diff = checkMetadata(py, args.folder, expected);
    const code = runPytest(py, args.folder, args.pytest);
    return code !== 0 ? code : diff ? 1 : 0;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // npm runs scripts in this package's folder, and says in INIT_CWD where it was run
    process.exitCode = await runLibrary(parseArgs(process.argv.slice(2), process.env.INIT_CWD ?? process.cwd()));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
