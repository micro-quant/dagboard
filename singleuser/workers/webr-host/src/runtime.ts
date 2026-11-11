// R's runtime as the webR host's assets hold it: webR's version, R's, and R's packages by
// name and version, as `installed.packages()` lists them in that R. The monoserver's runtime
// catalogue reads them (singleuser/monoserver/src/runtimes.ts), so a bundle's runtime lock pins what
// its R bricks ran on. The host's tests check them against the R that runs (test/webr.slow.test.ts).
// It imports only the R bridge's list of its packages, which imports nothing, so the monoserver can
// import it alone. R's brick libraries are in src/libraries.json, by name and version, which
// userlibs/release/release.py bump --app sets from the tree, and npm run pin from a pinned release
// (@microquant/pyodide-host's build/pin.ts), each at its own repo's version.

import { BRIDGE_PACKAGES } from '@microquant/r-bridge/packages';
import libraries from './libraries.json' with { type: 'json' };

/** webR's version, from its release on GitHub (build/plan.ts). */
export const WEBR_VERSION = '0.6.0';

/** The R that webR runs. */
export const R_VERSION = '4.6.0';

/** An R package the assets hold, by name and version, as a runtime's dependencies name it. */
export interface RPackage {
  name: string;
  version: string;
}

/** R's base packages, which are part of R. */
export const BASE_PACKAGES = [
  'base', 'compiler', 'datasets', 'grDevices', 'graphics', 'grid', 'methods', 'parallel', 'splines', 'stats', 'stats4', 'tcltk', 'tools',
  'translations', 'utils',
];

/**
 * R's recommended packages, which the assets hold as webR's package repository builds them, and the
 * host mounts on a brick's first `library()`: what the R samples need. `needs` names the
 * packages R loads with one, which the host mounts before it, since R loads those itself.
 */
export const R_RECOMMENDED: readonly (RPackage & { needs: readonly string[] })[] = [
  { name: 'MASS', version: '7.3-66', needs: [] },
  { name: 'Matrix', version: '1.7-6', needs: ['lattice'] },
  { name: 'lattice', version: '0.23-1', needs: [] },
  { name: 'nlme', version: '3.1-171', needs: ['lattice'] },
  { name: 'survival', version: '3.8-12', needs: ['Matrix'] },
];

/**
 * The packages the R bridge itself uses (`@microquant/r-bridge/packages`), which the assets hold
 * beside the recommended ones: bit64 for int64s outside R's integers, and nanotime for times
 * with nanoseconds, with the packages R loads with them. lattice is one of the recommended ones.
 */
export const R_BRIDGE: readonly (RPackage & { needs: readonly string[] })[] = BRIDGE_PACKAGES
  .filter(({ name }) => !R_RECOMMENDED.some((pkg) => pkg.name === name))
  .map(({ name, version, needs }) => ({ name, version, needs }));

/** Every package the assets hold, which the host mounts the first time R loads one. */
export const R_ASSET_PACKAGES: readonly (RPackage & { needs: readonly string[] })[] = [...R_RECOMMENDED, ...R_BRIDGE];

/**
 * R's packages in the assets, as a runtime's dependencies list them: R's base packages, webR's own,
 * the recommended ones and the bridge's, by name, as `installed.packages()` sorts them in R's C
 * collation.
 */
export const R_PACKAGES: readonly RPackage[] = [
  ...BASE_PACKAGES.map((name) => ({ name, version: R_VERSION })),
  { name: 'webr', version: WEBR_VERSION },
  ...R_ASSET_PACKAGES.map(({ name, version }) => ({ name, version })),
].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/**
 * R's brick libraries that the assets hold, such as rexamples, by name and version: the default
 * library's release's, each at the version of its own repo's release, which its Python library
 * carries too.
 */
export const R_LIBRARIES: readonly RPackage[] = libraries;

/**
 * What R's runtime depends on, as the runtime catalogue lists it, so a bundle's runtime lock pins it:
 * R's packages and its brick libraries, as Pyodide's lists its packages and the Python libraries.
 */
export const R_DEPENDENCIES: readonly RPackage[] = [...R_PACKAGES, ...R_LIBRARIES]
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
