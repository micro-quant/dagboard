// The managed Python environment, as the assets' environment.json gives it: build/assets.ts
// writes it from build/plan.ts, into the assets and into the host's wheel, whose module enforces
// it. Its base loads when a worker starts. Its allow-list's packages load the first time a brick
// imports one, and the packages a library declares in its pyproject.toml's [tool.bricks] packages,
// which come with Start beside the library's code, load ahead when a dagboard that uses the
// library computes. A library that declares a package off
// the allow-list is refused. Each release of the environment has a name, which a workspace's lock
// pins.

/**
 * The distributions of the brick libraries that earlier releases of the environment built into
 * their assets, which a lock made on one of them lists among Python's packages. Libraries come with
 * Start now, as sources' packages, so a comparison of such a lock with a newer release's packages
 * leaves them out rather than say they were removed.
 */
export const FORMER_LIBRARY_PACKAGES: readonly string[] = ['microquant-brickutils', 'microquant-examples'];

/** The environment's file in the assets, and in the host's wheel beside its module. */
export const ENVIRONMENT_FILE = 'environment.json';

/** The managed environment of a release of the assets. Packages go by their names in the lock. */
export interface PythonEnvironment {
  /** The release's name, such as `py-2026.10`, or none in assets built before releases had names */
  release?: string;
  /** The base, without what it depends on: numpy, pandas and protobuf */
  base: string[];
  /** The allow-list: the optional packages a library may declare, without what they depend on */
  packages: string[];
  /**
   * What each library built into the release declares, by its name, such as `examples`: none from
   * the release that builds in no library on, whose libraries' declarations come with Start
   */
  libraries: Record<string, string[]>;
  /** What it never holds, even where a lock's package depends on it: micropip, and plotting and UI packages */
  never: string[];
}

const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === 'string');

/** Whether `value` is an environment.json. */
export function isPythonEnvironment(value: unknown): value is PythonEnvironment {
  const { release, base, packages, libraries, never } = (value ?? {}) as Partial<PythonEnvironment>;
  return (release === undefined || typeof release === 'string') && isNames(base) && isNames(packages) && isNames(never) && typeof libraries === 'object' && libraries !== null && !Array.isArray(libraries) &&
    Object.values(libraries).every(isNames);
}

/**
 * The packages of `declared` that the environment holds neither in its base nor in its allow-list,
 * in their order. A base package may be declared, though it's loaded already.
 */
export const undeclarable = (environment: Pick<PythonEnvironment, 'base' | 'packages'>, declared: readonly string[]): string[] =>
  declared.filter((name) => !environment.base.includes(name) && !environment.packages.includes(name));

/** What fetchedFiles reads of a lock: each package's file and what it depends on. */
export interface LockFiles {
  packages: Record<string, { file_name: string; depends: string[] }>;
}

/**
 * The files of `packages` and of what they depend on, but the base's, by their URLs from the assets
 * at `assets`, ending in `/`: what a window fetches ahead for a dagboard. A file the lock names by
 * its URL, as a release that takes Pyodide's packages from jsDelivr's does, keeps it. A
 * package the lock lacks is skipped.
 */
export function packageUrls(lock: LockFiles, environment: PythonEnvironment, packages: readonly string[], assets: string): string[] {
  const closure = (names: readonly string[]): Set<string> => {
    const found = new Set<string>();
    const add = (name: string): void => {
      const entry = lock.packages[name];
      if (entry !== undefined && !found.has(name)) {
        found.add(name);
        entry.depends.forEach(add);
      }
    };
    names.forEach(add);
    return found;
  };
  const base = closure(environment.base);
  return [...closure(packages)].filter((name) => !base.has(name)).sort().map((name) => new URL(lock.packages[name]!.file_name, assets).href);
}

/** The rejection of environment() where the assets have no environment.json, as older builds do. */
export class NoEnvironment extends Error {
  override name = 'NoEnvironment';
}

/** What the monoserver reads of the assets at a folder: their environment, and their packages' files. */
export interface EnvironmentAssets {
  /**
   * The environment, or a rejection: NoEnvironment when the assets have none, as older
   * builds do, and another error when the file couldn't be read, such as offline
   */
  environment(): Promise<PythonEnvironment>;
  /**
   * Fetches the files of the packages that `declared` names, a library of the release by its name
   * or the packages a library declares, with what they depend on, but the base's, so the window's
   * cache holds them before a brick imports them. Never rejects: a file that fails waits for its
   * first import.
   */
  prefetch(declared: { library: string } | { packages: readonly string[] }): Promise<void>;
}

/**
 * The environment of the assets at `assets`, ending in `/`, read with `fetch` when first asked for.
 * A read that succeeds is kept, so each file is fetched once, and one that fails isn't, so the next
 * call reads it again.
 */
export function environmentAssets(assets: string, fetch: (url: string) => Promise<Response> = globalThis.fetch): EnvironmentAssets {
  const read = async (file: string): Promise<unknown> => {
    const response = await fetch(`${assets}${file}`);
    if (!response.ok) {
      const message = `could not read ${assets}${file}: ${response.status} ${response.statusText}`;
      throw file === ENVIRONMENT_FILE && response.status === 404 ? new NoEnvironment(message) : new Error(message);
    }
    return response.json();
  };
  const kept = <T>(reading: () => Promise<T>): (() => Promise<T>) => {
    let value: Promise<T> | undefined;
    return () => {
      value ??= reading().catch((err: unknown) => {
        value = undefined;
        throw err;
      });
      return value;
    };
  };
  const assetsEnvironment = kept(async (): Promise<PythonEnvironment> => {
    const value = await read(ENVIRONMENT_FILE);
    if (!isPythonEnvironment(value)) {
      throw new Error(`${assets}${ENVIRONMENT_FILE} isn't a Python environment`);
    }
    return value;
  });
  const lock = kept(() => read('pyodide-lock.json') as Promise<LockFiles>);
  // Each file once
  const fetched = new Set<string>();
  return {
    environment: assetsEnvironment,
    prefetch: async (declared) => {
      try {
        const env = await assetsEnvironment();
        const packages = 'library' in declared ? env.libraries[declared.library] ?? [] : declared.packages;
        const urls = packageUrls(await lock(), env, packages, assets).filter((url) => !fetched.has(url));
        urls.forEach((url) => fetched.add(url));
        await Promise.all(urls.map(async (url) => {
          try {
            const response = await fetch(url);
            if (!response.ok) {
              throw new Error(`could not read ${url}: ${response.status} ${response.statusText}`);
            }
            // Read through, so the window's cache keeps the whole file
            await response.arrayBuffer();
          } catch {
            fetched.delete(url);
          }
        }));
      } catch {
        // The bricks load what they import when they run
      }
    },
  };
}
