// What the webR host's assets hold: webR's runtime, from its release on GitHub, R's
// recommended packages and the R bridge's own, as webR's package repository builds them,
// the R bridge's code, the managed R environment, and the licence texts that the app's licences
// file shows for them. They hold no brick library: R's libraries come with Start, from the sources
// that hold them, with what each declares.
// Every file that comes from outside is pinned by its SHA-256. The assets are part of the
// environment release that the Pyodide host's ENVIRONMENT_RELEASE names, which webr.json
// records: a change to webR, R, R's packages or the R bridge needs a new release
// name there, as a change to Pyodide does, so a workspace pinned to the earlier one keeps running
// on its folder until it takes the update.

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RLibrary } from '@microquant/r-bridge/library';
import { BRIDGE_PACKAGES } from '@microquant/r-bridge/packages';
import { R_ALLOWED, R_BASE, undeclarable, type REnvironment } from '../src/environment.ts';
import { packageFile, PACKAGES_FOLDER } from '../src/packages.ts';
import { R_ASSET_PACKAGES, R_VERSION, type RPackage, WEBR_VERSION } from '../src/runtime.ts';

/** This package's folder. */
export const PACKAGE = dirname(dirname(fileURLToPath(import.meta.url)));

/** A file from outside, by its URL and SHA-256. */
export interface Pinned {
  url: string;
  sha256: string;
}

/** webR 0.6.0, with R 4.6.0: its release's tarball, which holds what runs R and its REPL. */
export const WEBR: Pinned & { version: string; r: string } = {
  version: WEBR_VERSION,
  r: R_VERSION,
  url: 'https://github.com/r-wasm/webr/releases/download/v0.6.0/webr-0.6.0.tar.gz',
  sha256: '04c56d16c3ad29265a2c4ffcb800ee0b72ab6dd64dd678c9c8fec81a832cb8cc',
};

/**
 * What the assets take from the tarball's folder, `webr-<version>/`: what runs R, which are webR's
 * own files, unmodified. The REPL, its page and the source maps stay out.
 */
export const RUNTIME_FILES = ['webr.mjs', 'webr-worker.js', 'R.js', 'R.wasm', 'libRblas.so', 'libRlapack.so', 'vfs'];

/**
 * The licence texts, which the tarball doesn't hold: webR's, with the GPL 3 its binaries are under
 * and the MIT licence of its JavaScript, at the release's tag, the GPL 2 from R's sources at
 * R 4.6.0's tag, since R is under the GPL 2 or 3, and the LGPL 2.1 from the same, which survival is
 * under.
 */
export const LICENSE_TEXTS: (Pinned & { file: string })[] = [
  {
    file: 'LICENSE.md',
    url: 'https://raw.githubusercontent.com/r-wasm/webr/v0.6.0/LICENSE.md',
    sha256: '0ac1bff20e1329e244669e318269e6b40f327aecc78c3f18376ac59e923dde23',
  },
  {
    file: 'R-COPYING',
    url: 'https://raw.githubusercontent.com/wch/r-source/tags/R-4-6-0/doc/COPYING',
    sha256: 'e6d6a009505e345fe949e1310334fcb0747f28dae2856759de102ab66b722cb4',
  },
  {
    file: 'R-LGPL-2.1',
    url: 'https://raw.githubusercontent.com/wch/r-source/tags/R-4-6-0/share/licenses/LGPL-2.1',
    sha256: 'dc626520dcd53a22f727af3ee42c770e56c97a64fe3adb063799d8ab032fe551',
  },
];

/** webR's package repository, which holds R's recommended packages built for the R the assets run. */
export const R_REPOSITORY = `https://repo.r-wasm.org/bin/emscripten/contrib/${R_VERSION.split('.').slice(0, 2).join('.')}`;

/** A package the assets hold, pinned by URL and SHA-256, with what the app's licences file shows for it. */
export interface PinnedPackage extends Pinned, RPackage {
  /** Its file in the assets, under PACKAGES_FOLDER. */
  file: string;
  /** Its licence, as an SPDX expression. */
  license: string;
  /** Where its source is. */
  source: string;
  /**
   * The licence text the app's licences file shows with it: a file in the assets, as LICENSE_TEXTS
   * names one, or a path inside the package's own archive, which the build copies out beside it.
   */
  licenseText: { asset: string } | { inArchive: string };
}

// What each recommended package is pinned and licensed by, by name. The repository's PACKAGES index
// declares the licence; `inArchive` is a licence file the package itself carries.
const PINS: Record<string, Omit<PinnedPackage, keyof RPackage | 'file' | 'url' | 'source'>> = {
  MASS: {
    sha256: '2abe66de8f442fdc0cd221bdb0e774ea17f56ff963dc0275bcfcd2add27ee3b5',
    license: 'GPL-2.0-only OR GPL-3.0-only',
    licenseText: { asset: 'R-COPYING' },
  },
  Matrix: {
    sha256: 'a6caf93b993de359eab932fff8ac0c39d7e2f372b885458f0f98051a9be82237',
    license: 'GPL-2.0-or-later',
    licenseText: { inArchive: 'Matrix/LICENCE' },
  },
  lattice: {
    sha256: 'b1f6c45be57330e13595bfeb87550c21e3b09d6ee2a58551c19911d345a72722',
    license: 'GPL-2.0-or-later',
    licenseText: { asset: 'R-COPYING' },
  },
  nlme: {
    sha256: '367d4c9dc2fcff190a7762b0db9a1b694dc3199258934c0be7071449079c552d',
    license: 'GPL-2.0-or-later',
    licenseText: { asset: 'R-COPYING' },
  },
  survival: {
    sha256: 'a1e35add8cb37a3e7096ffc7a3f4484b1a8a3d0c9d7b59947095837a09bf3935',
    license: 'LGPL-2.0-or-later',
    licenseText: { asset: 'R-LGPL-2.1' },
  },
};

// The bridge's packages, pinned by the R bridge itself: each is under the GPL 2 or a choice
// that includes it, and carries no licence file of its own
for (const pkg of BRIDGE_PACKAGES) {
  PINS[pkg.name] ??= { sha256: pkg.sha256, license: pkg.license, licenseText: { asset: 'R-COPYING' } };
}

/** R's packages the assets hold, each pinned by its URL and SHA-256. */
export const R_PACKAGE_FILES: readonly PinnedPackage[] = R_ASSET_PACKAGES.map(({ name, version }) => ({
  name,
  version,
  file: packageFile({ name, version }),
  url: `${R_REPOSITORY}/${packageFile({ name, version })}`,
  source: `https://cran.r-project.org/src/contrib/${name}_${version}.tar.gz`,
  ...PINS[name]!,
}));

/** Where the assets hold the packages. */
export { PACKAGES_FOLDER };

/**
 * The file in the assets that holds a package's licence text: one of LICENSE_TEXTS, or the file the
 * build copies out of the package's own archive, beside it.
 */
export const packageLicenseFile = ({ name, licenseText }: PinnedPackage): string =>
  'asset' in licenseText ? licenseText.asset : `${PACKAGES_FOLDER}${name}-${licenseText.inArchive.split('/').pop()!}`;

/** Where the assets name the R bridge's files (`@microquant/r-bridge`'s R/), which the host loads in R_FILES's order. */
export const BRIDGE_FOLDER = 'bridge/';

/** The R bridge's R/ folder, beside the src/ of its package's entry. */
export const BRIDGE_SOURCES = join(dirname(dirname(createRequire(import.meta.url).resolve('@microquant/r-bridge'))), 'R');

/** The assets' manifest, which says what they hold and the SHA-256 of each file. */
export const MANIFEST = 'webr.json';

/**
 * The managed R environment, as the assets' environment.json gives it (src/environment.ts): the
 * base, the allow-list, and what each of `libraries` declares off the base, by its name: none in
 * the assets, whose libraries come with Start. Throws for a library that declares a package off
 * both, naming it.
 */
export function rEnvironment(libraries: readonly Pick<RLibrary, 'name' | 'packages'>[] = []): REnvironment {
  const env: REnvironment = { base: [...R_BASE], packages: [...R_ALLOWED], libraries: {} };
  for (const { name, packages } of libraries) {
    const off = undeclarable(env, packages);
    if (off.length > 0) {
      throw new Error(`${name}'s DESCRIPTION declares ${off.join(', ')}, which the R environment's allow-list (src/runtime.ts's R_RECOMMENDED) doesn't hold`);
    }
    env.libraries[name] = packages.filter((pkg) => !env.base.includes(pkg));
  }
  return env;
}
