// The R packages the bridge itself uses: bit64 for int64s outside R's integers, and
// nanotime for times with nanoseconds, with the packages R loads with them. webR's package
// repository builds each one for the R that webR runs, as a `.tgz` that webR mounts in R's library
// without unpacking it. `npm run fetch` puts them in .webr/packages/ for the tests in Node, and the
// webR host's assets hold them, mounted the first time a value needs one. It imports nothing, so
// the webR host's runtime catalogue can import it alone.

/** webR's package repository, for R 4.6, which webR 0.6.0 runs. */
export const R_REPOSITORY = 'https://repo.r-wasm.org/bin/emscripten/contrib/4.6';

/** A package from webR's repository, pinned by its version and SHA-256. */
interface BridgePackage {
  name: string;
  version: string;
  sha256: string;
  /** Its licence, as an SPDX expression, from the repository's PACKAGES index. */
  license: string;
  /** The packages R loads with it, which a host mounts first. */
  needs: readonly string[];
}

/**
 * The bridge's packages, each after the ones it needs. lattice, which zoo needs, is one of R's
 * recommended packages, which the webR host's assets hold already.
 */
export const BRIDGE_PACKAGES: readonly BridgePackage[] = [
  {
    name: 'bit',
    version: '4.6.0',
    sha256: '9bb31d547e7fdf83ff1f8fc5aaa820389dd968293da29d12f7a2a7790a3eb058',
    license: 'GPL-2.0-only OR GPL-3.0-only',
    needs: [],
  },
  {
    name: 'bit64',
    version: '4.8.6',
    sha256: '52770de052321f4899c617d210b7baf51a7028ea7b6202e1fbbd86bfa1908e71',
    license: 'GPL-2.0-only OR GPL-3.0-only',
    needs: ['bit'],
  },
  {
    name: 'Rcpp',
    version: '1.1.2',
    sha256: '87746dcb2b15bb70f944a9585287d5e2876fc7dcb120473d2cb27b9a2ed410b4',
    license: 'GPL-2.0-or-later',
    needs: [],
  },
  {
    name: 'RcppCCTZ',
    version: '0.2.14',
    sha256: '416877334036ce0aac11bf2db5cc196f6dbb973938e5b45270e8d7bff0e83184',
    license: 'GPL-2.0-or-later',
    needs: ['Rcpp'],
  },
  {
    name: 'lattice',
    version: '0.23-1',
    sha256: 'b1f6c45be57330e13595bfeb87550c21e3b09d6ee2a58551c19911d345a72722',
    license: 'GPL-2.0-or-later',
    needs: [],
  },
  {
    name: 'zoo',
    version: '1.9-1',
    sha256: 'c3dd43342691e817161b98de107c71b89b647af2a04d3b083f80c1c52bca949b',
    license: 'GPL-2.0-only OR GPL-3.0-only',
    needs: ['lattice'],
  },
  {
    name: 'nanotime',
    version: '0.3.15',
    sha256: '824e826d142d7a51ed1a5ab172b97edc8b6d7c3c27cd5ae17f054e81626fe37a',
    license: 'GPL-2.0-or-later',
    needs: ['bit64', 'RcppCCTZ', 'zoo'],
  },
];

/** A package's file, as webR's repository names it. */
export const packageFile = ({ name, version }: { name: string; version: string }): string => `${name}_${version}.tgz`;
