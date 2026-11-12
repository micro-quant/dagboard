// What the Pyodide host's assets hold, which build/assets.ts writes and the runtime
// catalogue pins through src/packages.json:
// - Pyodide's packages that bricks may use, from the release's lock, as bridge-core-pyodide checks them;
// - the wheels the build makes: bridge-core with the shared *_pb2 modules, the host's module, and
//   the sdists the libraries depend on, which Pyodide has no build of;
// - each brick library's wheel, from the default library's release (build/library.ts);
// - UPGRADES, the release's pure-Python packages that the assets build from PyPI instead.
// Those packages are the managed Python environment: its base, which a worker loads at
// start, and its allow-list, whose packages load the first time a brick imports them, or when a
// dagboard whose libraries declare them opens. A library declares those its bricks import in its
// pyproject.toml's [tool.bricks] packages, and the host refuses a brick's import of any other.
// A library's wheel depends on numpy and pandas only, so scipy loads only for the bricks that need it.
// The environment is released under a name, ENVIRONMENT_RELEASE, which a workspace's lock pins.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_CORE_PACKAGES, BRIDGE_CORE_PATH, lockFile, parseRequirement, projectDependencies, type Sdist, SDISTS, sdistsFor, withDependencies,
} from '@microquant/bridge-core-pyodide';
import { readPyproject } from '@microquant/contracts/repo-layout';
import type { Lockfile, LockfilePackage } from 'pyodide';
import { undeclarable, type PythonEnvironment } from '../src/environment.ts';
import { LIBRARY_RELEASE, type LibrarySource, projectValue, type ReleasedLibrary, releasedLibraries } from './library.ts';

export { projectValue } from './library.ts';

/** This package's folder. */
export const PACKAGE = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

const [BRIDGE_CORE, SHARED_PY] = BRIDGE_CORE_PATH;

// A package's name, as the lock gives it (PEP 503)
const normalize = (name: string): string => parseRequirement(name).name;

/**
 * The name of the environment release these assets are: Pyodide's release, with our bridge
 * and the default libraries, and the webR host's assets, whose webr.json names it too. A
 * workspace's lock pins it, and runs on it until the user takes a newer one, after its dagboards are
 * recomputed on it and compared. Name a new one, `py-<year>.<month>` or `py-<year>.<month>.<n>`, for
 * a change whose results a workspace should check before it moves: another Pyodide release, a
 * package's version, the default libraries' bricks, or webR, R, R's packages or the R bridge.
 */
export const ENVIRONMENT_RELEASE = 'py-2026.10';

/**
 * The managed environment's base, which a worker loads at start: Python, and bridge-core's
 * packages, numpy, pandas and protobuf, with what they depend on. Tables cross the bridge as pandas'
 * DataFrames and Series, so pandas is in it.
 */
export const BASE_PACKAGES = BRIDGE_CORE_PACKAGES;

/**
 * The allow-list: the environment's optional packages, by their names in the lock, each
 * loaded the first time a brick imports it, with what it depends on. A library declares those its
 * bricks import in [tool.bricks] packages. They're Pyodide's builds, but ta, which Pyodide has none
 * of: the assets build it from its sdist, pinned in SDISTS, as the release's, never at run time.
 * Never on it: NEVER_ALLOWED.
 */
export const ALLOWED_PACKAGES = [
  // Statistics, science and machine learning
  'scipy', 'scikit-learn', 'statsmodels', 'networkx',
  // Data: Parquet, Excel, time zones and caches
  'pyarrow', 'python-calamine', 'tzdata', 'cachetools',
  // HTTP, through the browser's fetch
  'requests',
  // Technical analysis, for the examples' indicators
  'ta',
];

/**
 * What the allow-list never holds: micropip, which installs packages from PyPI at run time,
 * and plotting and UI packages, since the widgets show and take data.
 */
export const NEVER_ALLOWED = ['micropip', 'matplotlib', 'seaborn', 'plotly', 'bokeh', 'altair', 'ipywidgets'];

/** The release's packages that the assets keep from its lock: the base and the allow-list, less what the build makes from sdists. */
export const RELEASE_PACKAGES = [
  ...BASE_PACKAGES, ...ALLOWED_PACKAGES.filter((name) => !SDISTS.some((sdist) => normalize(sdist.name) === name)),
];

/** What the assets' lock changes in the release's entries. */
export const OVERRIDES: Record<string, Partial<LockfilePackage>> = {
  // The bricks need none of what the release's networkx depends on, matplotlib among them
  networkx: { depends: [] },
  // Pyodide has no system time zones, so zoneinfo reads tzdata's: a brick that imports zoneinfo, or
  // pandas, which names time zones through zoneinfo, loads it
  tzdata: { imports: ['tzdata', 'zoneinfo'] },
};

/**
 * The release's pure-Python packages that the assets build from their sdists on PyPI instead, as
 * they do the libraries' sdists, since the release's builds have advisories that these versions fix.
 * Each keeps what the release's entry depends on. One goes once a Pyodide release brings
 * its version or a newer one.
 */
export const UPGRADES: Sdist[] = [
  // GHSA-6q48-6c7w-9gw2: the release has 2026.4.22
  { name: 'certifi', version: '2026.10.23', sha256: 'a9895e6e2758b371e0545e321a3a8fd1fcfd9829ada8824a936dfb16aaaf36cd' },
  // GHSA-65pc-fj4g-8rjx: the release has 3.11
  { name: 'idna', version: '3.20', sha256: 'a7db850025b95ded1eae8a46181a1a6c56c92c96f0e2b005d9ff8dc0210cab44' },
  // GHSA-8988-9cw3-xx77, GHSA-mf9v-mfxr-j63j, GHSA-qccp-gfcp-xxvc, GHSA-vxq7-64xx-v4gw, GHSA-gh4c-6fx4-qh6g: the release has 2.6.3
  { name: 'urllib3', version: '2.8.0', sha256: '63bf2ead4c879426ebf22ef2a781eeb4aa3b4ae798a0435506f8687fd5bb9b63' },
];

/** What a library's wheel, or an sdist's, depends on in the lock. ta needs no more. */
export const LIBRARY_DEPENDS = ['numpy', 'pandas'];

/** A wheel the build makes, as the lock lists it. */
export interface Wheel {
  /** Its name in the lock, normalized (PEP 503) */
  name: string;
  version: string;
  depends: string[];
  /** What pip builds it from: a folder with a pyproject.toml, or an sdist from PyPI */
  folder?: string;
  sdist?: Sdist;
  /** Or the brick library of the default library's release that it is, which the build takes as the release holds it */
  library?: ReleasedLibrary;
  /** Files added to it, by their path in the wheel */
  add?: Record<string, string>;
}

/** A package by its name in the lock and its version, as src/packages.json lists it. */
export interface Package {
  name: string;
  version: string;
}

export const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const pyproject = (folder: string): string => readFileSync(join(folder, 'pyproject.toml'), 'utf8');

/** The wheels the build makes, in the order it builds them. */
export function wheels(source: LibrarySource = LIBRARY_RELEASE): Wheel[] {
  const fromFolder = (folder: string, depends: string[], add?: Record<string, string>): Wheel => {
    const text = pyproject(folder);
    return { name: normalize(projectValue(text, 'name')), version: projectValue(text, 'version'), depends, folder, add };
  };
  const pb2 = readdirSync(SHARED_PY).filter((file) => file.endsWith('_pb2.py')).sort();
  const bridgeCore = fromFolder(BRIDGE_CORE, BRIDGE_CORE_PACKAGES, Object.fromEntries(pb2.map((file) => [file, join(SHARED_PY, file)])));
  const libraries = releasedLibraries(source);
  // A format-4 library names the sdists in its pyenv.json's packages, as its pyproject.toml's dependencies do in format 3
  const sdistsOf = (library: ReleasedLibrary): Sdist[] =>
    (library.pyenv === undefined ? sdistsFor(pyproject(library.source)) : SDISTS.filter(({ name }) => Object.hasOwn(library.pyenv!.packages ?? {}, name)));
  const sdists = new Map(libraries.flatMap(sdistsOf).map((sdist) => [sdist.name, sdist]));
  return [
    bridgeCore,
    fromFolder(join(PACKAGE, 'py'), [bridgeCore.name]),
    ...libraries.map((library) => ({ name: normalize(library.distribution), version: library.version, depends: LIBRARY_DEPENDS, library })),
    ...[...sdists.values()].map((sdist) => ({ name: normalize(sdist.name), version: sdist.version, depends: LIBRARY_DEPENDS, sdist })),
  ];
}

/**
 * The wheels the build makes of UPGRADES, after wheels(), each with what the release's entry
 * depends on. They stand in for the release's packages, so a window fetches them as it does those.
 */
export function upgrades(lock: Lockfile = lockFile()): Wheel[] {
  const kept = withDependencies(changedLock(lock), RELEASE_PACKAGES);
  return UPGRADES.map((sdist) => {
    const entry = kept.find((found) => found.name === sdist.name);
    if (!entry) {
      throw new Error(`The assets keep no ${sdist.name} of the release to upgrade`);
    }
    return { name: sdist.name, version: sdist.version, depends: entry.depends, sdist };
  });
}

// The release's lock, with OVERRIDES
function changedLock(lock: Lockfile): Lockfile {
  return { ...lock, packages: Object.fromEntries(Object.entries(lock.packages).map(([name, entry]) => [name, { ...entry, ...OVERRIDES[name] }])) };
}

/** The release's entries that the assets keep, with OVERRIDES and without UPGRADES, by name. */
export function releaseEntries(lock: Lockfile = lockFile()): LockfilePackage[] {
  const upgraded = new Set(UPGRADES.map(({ name }) => name));
  return withDependencies(changedLock(lock), RELEASE_PACKAGES).filter(({ name }) => !upgraded.has(name));
}

/**
 * The release's packages that a window caches only when a brick first imports them, or a dagboard
 * whose libraries declare them opens, rather than in the background: the allow-list's, with
 * what they depend on, but for the base's.
 */
export function lazyPackages(lock: Lockfile = lockFile()): string[] {
  const changed = changedLock(lock);
  const base = new Set(withDependencies(changed, BASE_PACKAGES).map(({ name }) => name));
  return withDependencies(changed, RELEASE_PACKAGES).map(({ name }) => name).filter((name) => !base.has(name));
}

/** What a library of the default library's release declares in [tool.bricks] packages, or in format 4, in its pyenv.json's packages. */
export const declaredPackages = (library: ReleasedLibrary): string[] =>
  (library.pyenv === undefined ? readPyproject(pyproject(library.source)).packages : Object.keys(library.pyenv.packages ?? {}));

/**
 * The managed environment, as the assets' environment.json gives it (src/environment.ts): its
 * release's name, the base, the allow-list, what each library of the default library's release
 * declares, by its name, and NEVER_ALLOWED.
 * Throws for a library that declares a package off the allow-list.
 */
export function environment(source: LibrarySource = LIBRARY_RELEASE): PythonEnvironment {
  const env: PythonEnvironment = { release: ENVIRONMENT_RELEASE, base: [...BASE_PACKAGES], packages: [...ALLOWED_PACKAGES], libraries: {}, never: [...NEVER_ALLOWED] };
  for (const library of releasedLibraries(source)) {
    const declared = declaredPackages(library);
    const off = undeclarable(env, declared);
    if (off.length > 0) {
      throw new Error(`${library.source}/${library.pyenv === undefined ? 'pyproject.toml' : 'pyenv.json'} declares ${off.join(', ')}, which the allow-list (build/plan.ts) doesn't hold`);
    }
    env.libraries[library.name] = declared;
  }
  return env;
}

/** What src/packages.json lists: every package of the assets' lock, by name. */
export function plannedPackages(source: LibrarySource = LIBRARY_RELEASE): Package[] {
  return [...releaseEntries(), ...wheels(source), ...upgrades()].map(({ name, version }) => ({ name, version })).sort(byName);
}

/**
 * What the assets take from Pyodide's release and from PyPI, by name and version, sorted: what the
 * app ships of other projects' Python, for the nightly scan (vuln-scan.yml) to check.
 */
export function thirdPartyPackages(source: LibrarySource = LIBRARY_RELEASE): Package[] {
  return [...releaseEntries(), ...upgrades(), ...wheels(source).filter((wheel) => wheel.sdist !== undefined)]
    .map(({ name, version }) => ({ name, version })).sort(byName);
}

/** The protobuf that bridge-core pins, which describing the bricks in CPython needs, such as `protobuf==6.31.1`. */
export function protobufPin(): string {
  const pin = projectDependencies(pyproject(BRIDGE_CORE)).find((requirement) => parseRequirement(requirement).name === 'protobuf');
  if (!pin) {
    throw new Error(`${BRIDGE_CORE}/pyproject.toml pins no protobuf`);
  }
  return pin;
}
