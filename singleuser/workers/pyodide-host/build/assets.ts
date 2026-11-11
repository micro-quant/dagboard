// Builds the Pyodide host's assets: the static folder a worker starts Pyodide from
// (src/assets.ts), which the app's release serves. build/plan.ts says what goes in: Pyodide from the npm package,
// Pyodide's packages from bridge-core-pyodide's folder, the wheels pip builds, the libraries' wheels from the
// default library's release (build/library.ts), whose pinned archives it fetches first, where the
// release is a published one (npm run fetch:libraries), each library's file, each R library's, read from
// its bricks' roxygen tags, a pyodide-lock.json of only these, and the managed environment's
// environment.json, which the host's wheel holds too, beside its package. Everything Python is precompiled, in zips stored uncompressed (build/repack.py).
//   npm run build:assets --workspace @microquant/pyodide-host [-- --python <exe>] [--out <dir>]
// <exe> is a CPython 3.14, since the bytecode must be Pyodide's: by default python3.14 where it's
// on PATH, else python3 (build/python.ts). The build keeps a venv for each library in .build/,
// with the library's requirements.txt, in which pip builds the wheels and bridge-core describes the
// bricks, and it reads PyPI for them. <dir> is dist/ by default, and is emptied first. The build also writes src/packages.json, which lists the
// lock's packages for the runtime catalogue, copies the library's releases (build/library-releases.ts), and records what <dir> was built from (build/inputs.ts),
// for npm run su to see when it's stale. Relative paths are from the folder npm was run in.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describeInCPython, lockFile, missingFiles, PACKAGE_DIR, sha256 } from '@microquant/bridge-core-pyodide';
import { libraryFile } from '@microquant/r-bridge/library';
import type { LockfilePackage } from 'pyodide';
import { inputsHash, recordBuilt } from './inputs.ts';
import { buildRelease, fetchDefaultSources, releasedLibraries } from './library.ts';
import { copyLibraryReleases } from './library-releases.ts';
import { HOST_PACKAGE } from '../src/assets.ts';
import { ENVIRONMENT_FILE } from '../src/environment.ts';
import { byName, environment, PACKAGE, type Package, plannedPackages, protobufPin, releaseEntries, upgrades, UPGRADES, type Wheel, wheels } from './plan.ts';
import { defaultPython } from './python.ts';

const USAGE = 'Usage: npm run build:assets --workspace @microquant/pyodide-host [-- --python <exe>] [--out <dir>]';

/** Where Pyodide puts a package's files, and its standard library: the file names in the bytecode. */
const SITE_PACKAGES = '/lib/python3.14/site-packages/';
const STDLIB = '/lib/python314.zip/';

/** Pyodide's own files, which loadPyodide fetches from the assets besides the lock and the standard library. */
const CORE = ['pyodide.asm.mjs', 'pyodide.asm.wasm'];

/** The environment's file in the host's wheel, at its top, beside its package (py/pyodide_host/). */
const HOST_ENVIRONMENT_FILE = 'pyodide_host_environment.json';

/** The packages of the assets' lock, which the runtime catalogue lists (singleuser/monoserver/src/runtimes.ts). */
const PACKAGES_FILE = join(PACKAGE, 'src', 'packages.json');

interface AssetsArgs {
  python: string;
  out: string;
}

/** Reads `[--python <exe>] [--out <dir>]`, with relative paths from `cwd`. */
export function parseArgs(argv: string[], cwd: string): AssetsArgs {
  const args = { python: defaultPython(), out: join(PACKAGE, 'dist') };
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (value === undefined || !['--python', '--out'].includes(argv[i])) {
      throw new Error(USAGE);
    }
    if (argv[i] === '--out') {
      args.out = resolve(cwd, value);
    } else {
      // A bare command name, such as python3.14, is looked up on PATH
      args.python = value.includes('/') ? resolve(cwd, value) : value;
    }
  }
  return args;
}

// Runs a command and gives its output. pip's errors go to stderr as they come.
function run(command: string, args: string[], env?: NodeJS.ProcessEnv): string {
  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], env: env ?? process.env, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
  return result.stdout;
}

/** A zip for build/repack.py to write: see its docstring. */
interface RepackJob {
  src: string;
  dst: string;
  mode: 'sourceless' | 'pycache';
  prefix: string;
  add?: Record<string, string>;
  library?: string;
}

// Runs build/repack.py on `jobs`, in `tmp`, and gives the top-level modules of each zip it wrote, in
// the jobs' order. The sourceless jobs run in a Python with -X no_debug_ranges, so their bytecode has
// no column tables: those say which part of a source line a traceback underlines, and a module
// without its source has no line to underline. Brotli hardly shrinks them, and they were about a
// tenth of what a first visit downloads. Code that keeps its source keeps them, for its tracebacks.
function repack(python: string, jobs: RepackJob[], tmp: string): string[][] {
  const imports: string[][] = [];
  for (const mode of ['sourceless', 'pycache'] as const) {
    const indexes = jobs.flatMap((job, i) => (job.mode === mode ? [i] : []));
    if (indexes.length === 0) {
      continue;
    }
    const file = join(tmp, `jobs-${mode}.json`);
    writeFileSync(file, JSON.stringify(indexes.map((i) => jobs[i])));
    const flags = mode === 'sourceless' ? ['-X', 'no_debug_ranges'] : [];
    const printed = JSON.parse(run(python, [...flags, join(PACKAGE, 'build', 'repack.py'), file])) as string[][];
    indexes.forEach((job, i) => {
      imports[job] = printed[i]!;
    });
  }
  return imports;
}

// A venv for the library at `folder`, with its requirements.txt and bridge-core's protobuf, kept
// in .build/ while they and the python are the same
function venv(python: string, folder: string): string {
  const dir = join(PACKAGE, '.build', `venv-${basename(folder)}`);
  const requirements = join(folder, 'requirements.txt');
  if (!existsSync(requirements)) {
    throw new Error(`${folder} has no requirements.txt to describe its bricks with`);
  }
  const stamp = createHash('sha256').update(run(python, ['-VV'])).update(readFileSync(requirements)).update(protobufPin()).digest('hex');
  const executable = join(dir, 'bin', 'python');
  if (!existsSync(join(dir, 'stamp')) || readFileSync(join(dir, 'stamp'), 'utf8') !== stamp) {
    console.log(`Installing ${relative(process.cwd(), requirements)} in ${relative(process.cwd(), dir)}`);
    rmSync(dir, { recursive: true, force: true });
    run(python, ['-m', 'venv', dir]);
    run(executable, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '-r', requirements, protobufPin()]);
    writeFileSync(join(dir, 'stamp'), stamp);
  }
  return executable;
}

const PIP_WHEEL = ['-m', 'pip', 'wheel', '--no-deps', '--quiet', '--disable-pip-version-check'];

// Builds `wheel` with `python`'s pip into a new folder in `dir`: an sdist with its SHA-256 checked
function buildWheel(python: string, wheel: Wheel, dir: string): string {
  const into = mkdtempSync(join(dir, 'wheel-'));
  if (wheel.sdist) {
    const { name, version, sha256: hash } = wheel.sdist;
    const requirements = join(dir, `${name}.txt`);
    writeFileSync(requirements, `${name}==${version} --hash=sha256:${hash}\n`);
    run(python, [...PIP_WHEEL, '--require-hashes', '--no-binary', name, '-w', into, '-r', requirements]);
  } else {
    run(python, [...PIP_WHEEL, '-w', into, wheel.folder!]);
  }
  const built = readdirSync(into).filter((file) => file.endsWith('.whl'));
  // A wheel's file name starts with its name, with _ for -, and its version
  if (built.length !== 1 || !built[0].toLowerCase().startsWith(`${wheel.name.replace(/-/g, '_')}-${wheel.version}-`)) {
    throw new Error(`pip wheel made ${built.join(', ') || 'no wheel'} for ${wheel.name} ${wheel.version}`);
  }
  return join(into, built[0]);
}

const size = (bytes: number): string => (bytes >= 1 << 20 ? `${(bytes / (1 << 20)).toFixed(2)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`);

function files(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]).sort();
}

/** Builds the assets into `out`, and writes src/packages.json and src/library-releases.json. */
export async function buildAssets({ python, out }: AssetsArgs): Promise<void> {
  const version = run(python, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])']).trim();
  if (version !== '3.14') {
    throw new Error(`${python} is Python ${version}: the assets' bytecode needs CPython 3.14, Pyodide 314's Python`);
  }
  const release = releaseEntries();
  // Refuses a library that declares a package off the allow-list
  const env = environment();
  const missing = await missingFiles(PACKAGE_DIR, release);
  if (missing.length > 0) {
    throw new Error(`${PACKAGE_DIR} lacks Pyodide's ${missing.join(', ')}: run npm run fetch --workspace @microquant/bridge-core-pyodide`);
  }
  if (existsSync(out) && readdirSync(out).length > 0 && !existsSync(join(out, 'pyodide-lock.json'))) {
    throw new Error(`${out} holds files but no pyodide-lock.json: give an empty folder, or one this build wrote`);
  }
  // Before reading them, so that a change during the build shows as one after it
  const inputs = inputsHash();
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'libraries'), { recursive: true });
  writeFileSync(join(out, ENVIRONMENT_FILE), `${JSON.stringify(env, null, 2)}\n`);

  const tmp = mkdtempSync(join(tmpdir(), 'pyodide-assets-'));
  try {
    const start = Date.now();
    const libraries = releasedLibraries();
    const venvs = new Map(libraries.map((library) => [library.source, venv(python, library.source)]));
    // Any of them builds the wheels, the release's included
    const builder = venvs.get(libraries[0]?.source ?? '');
    if (builder === undefined) {
      throw new Error("The default library's release holds no brick library");
    }
    const libraryRelease = buildRelease(builder, join(tmp, 'release'));
    const planned = [...wheels(), ...upgrades()];
    const built = planned.map((wheel) => (wheel.library ? libraryRelease.wheels.get(wheel.library.distribution)! : buildWheel(builder, wheel, tmp)));

    // Each library's file, which lists its bricks in the app, without its indents: a first visit
    // downloads them all, within its budget
    const names = libraries.map(({ source }) => {
      const file = JSON.parse(describeInCPython(venvs.get(source)!, source, mkdtempSync(join(tmp, 'library-')))) as { name: string };
      writeFileSync(join(out, 'libraries', `${file.name}.json`), `${JSON.stringify(file)}\n`);
      return file.name;
    });
    // And each R library's, whose bricks R's runtime runs, read from their roxygen tags in
    // the release's source package of it
    for (const library of libraryRelease.rLibraries) {
      writeFileSync(join(out, 'libraries', `${library.name}.json`), `${JSON.stringify(libraryFile(library))}\n`);
      names.push(library.name);
    }
    writeFileSync(join(out, 'libraries', 'index.json'), `${JSON.stringify(names)}\n`);

    const pyodide = dirname(createRequire(import.meta.url).resolve('pyodide/package.json'));
    const jobs: RepackJob[] = [
      { src: join(pyodide, 'python_stdlib.zip'), dst: join(out, 'python_stdlib.zip'), mode: 'sourceless', prefix: STDLIB },
      ...release.map((entry): RepackJob => ({ src: join(PACKAGE_DIR, entry.file_name), dst: join(out, entry.file_name), mode: 'sourceless', prefix: SITE_PACKAGES })),
      // A library's wheel leaves out the modules a browser can't run, which its file doesn't list.
      // An upgrade of the release's package is sourceless, as the release's packages are.
      ...planned.map((wheel, i): RepackJob => ({
        src: built[i], dst: join(out, basename(built[i])), mode: UPGRADES.includes(wheel.sdist!) ? 'sourceless' : 'pycache',
        prefix: SITE_PACKAGES, add: { ...wheel.add, ...(wheel.name === HOST_PACKAGE && { [HOST_ENVIRONMENT_FILE]: join(out, ENVIRONMENT_FILE) }) },
        ...(wheel.library !== undefined && { library: wheel.library.source }),
      })),
    ];
    const imports = repack(python, jobs, tmp).slice(1 + release.length);
    for (const file of CORE) {
      copyFileSync(join(pyodide, file), join(out, file));
    }

    const entries: LockfilePackage[] = [
      ...(await Promise.all(release.map(async (entry) => ({ ...entry, sha256: await sha256(join(out, entry.file_name)) })))),
      ...(await Promise.all(planned.map(async ({ name, version, depends }, i): Promise<LockfilePackage> => ({
        name, version, file_name: basename(built[i]), install_dir: 'site', sha256: await sha256(join(out, basename(built[i]))),
        package_type: 'package', imports: imports[i], depends,
      })))),
    ].sort(byName);
    const lock = { info: lockFile().info, packages: Object.fromEntries(entries.map((entry) => [entry.name, entry])) };
    writeFileSync(join(out, 'pyodide-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);

    const packages: Package[] = entries.map(({ name, version }) => ({ name, version }));
    if (JSON.stringify(packages) !== JSON.stringify(plannedPackages())) {
      throw new Error("The lock's packages differ from build/plan.ts's");
    }
    writeFileSync(PACKAGES_FILE, `${JSON.stringify(packages, null, 2)}\n`);
    copyLibraryReleases();
    recordBuilt(out, inputs);

    let total = 0;
    for (const file of files(out)) {
      const bytes = statSync(join(out, file)).size;
      total += bytes;
      console.log(`${file.padEnd(72)} ${size(bytes).padStart(11)}`);
    }
    console.log(`${out}: ${packages.length} packages, ${size(total)}, in ${((Date.now() - start) / 1000).toFixed(1)} s`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2), process.env.INIT_CWD ?? process.cwd());
    // The pinned releases' archives, which the libraries come from where the release is one
    await fetchDefaultSources();
    // npm runs scripts in this package's folder, and says in INIT_CWD where it was run
    await buildAssets(args);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
