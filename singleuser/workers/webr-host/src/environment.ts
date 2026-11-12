// The managed R environment, kept the way the Pyodide host keeps Python's: a base,
// which any brick may load, R's base packages and the R bridge's own, bit64 and nanotime with the
// packages R loads with them, and an allow-list, R's recommended packages, which a library declares
// in its DESCRIPTION's Depends or Imports for its bricks to load them. The environment holds nothing
// else. The build writes the environment to the assets' environment.json, and a library's
// declaration comes with Start, beside its code. The host refuses a
// library brick's load of a package its library didn't declare (packages.ts), and the workspace's
// own code, a temporary brick, may load any. The monoserver reads the file to refuse a source whose
// R library declares a package off it (singleuser/monoserver/src/environment.ts). It imports only
// runtime.ts and the R bridge's list of its packages, so the monoserver can import it alone.

import { BRIDGE_PACKAGES } from '@microquant/r-bridge/packages';
import { BASE_PACKAGES, R_ASSET_PACKAGES, R_RECOMMENDED, type RPackage } from './runtime.ts';

/**
 * The R libraries that earlier releases of the environment built into the webR host's assets,
 * which a lock made on one of them lists among R's packages. Libraries come with Start, as
 * sources' code, so a comparison of such a lock with a newer release's packages leaves them out
 * rather than say they were removed.
 */
export const FORMER_R_LIBRARIES: readonly string[] = ['rexamples'];

/** The environment's file in the assets. */
export const ENVIRONMENT_FILE = 'environment.json';

/** The managed R environment of the assets. Packages go by their names. */
export interface REnvironment {
  /** The base, which a library needn't declare: R's base packages, and the bridge's with what R loads with them */
  base: string[];
  /** The allow-list: the packages a library may declare */
  packages: string[];
  /** What each library built into the assets declares off the base, by its name, such as `rexamples`: none, since libraries come with Start */
  libraries: Record<string, string[]>;
}

/** The environment's base. */
export const R_BASE: readonly string[] = [...BASE_PACKAGES, ...BRIDGE_PACKAGES.map(({ name }) => name)];

/** The environment's allow-list: R's recommended packages. */
export const R_ALLOWED: readonly string[] = R_RECOMMENDED.map(({ name }) => name);

const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === 'string');

/** Whether `value` is an R environment.json. */
export function isREnvironment(value: unknown): value is REnvironment {
  const { base, packages, libraries } = (value ?? {}) as Partial<REnvironment>;
  return isNames(base) && isNames(packages) && typeof libraries === 'object' && libraries !== null && !Array.isArray(libraries) && Object.values(libraries).every(isNames);
}

/** The packages of `declared` that the environment holds neither in its base nor in its allow-list, in their order. */
export const undeclarable = (environment: Pick<REnvironment, 'base' | 'packages'>, declared: readonly string[]): string[] =>
  declared.filter((name) => !environment.base.includes(name) && !environment.packages.includes(name));

/**
 * The assets' packages that a library's bricks may load, by name, sorted: the base's, and those it
 * declares, each with the ones R loads with it. `packages` defaults to R_ASSET_PACKAGES.
 */
export function loadablePackages(declared: readonly string[], packages: readonly (RPackage & { needs: readonly string[] })[] = R_ASSET_PACKAGES): string[] {
  const needs = new Map(packages.map(({ name, needs }) => [name, needs]));
  const found = new Set<string>();
  const add = (name: string): void => {
    if (needs.has(name) && !found.has(name)) {
      found.add(name);
      needs.get(name)!.forEach(add);
    }
  };
  [...R_BASE, ...declared].forEach(add);
  return [...found].sort();
}
