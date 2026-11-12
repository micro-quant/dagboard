// The managed R environment: its base and allow-list, which the assets' environment.json gives
// with no library's declaration, since libraries come with Start, the record of what a library
// declares, which refuses a declaration off both by name, and the packages a library's bricks may
// load, with those R loads with them.

import { rLibraryFolder } from '@microquant/pyodide-host/library';
import { readRLibrary } from '@microquant/r-bridge/read-library';
import { describe, expect, it } from 'vitest';
import { rEnvironment } from '../build/plan.ts';
import { isREnvironment, loadablePackages, R_ALLOWED, R_BASE, undeclarable } from '../src/environment.ts';

// The R library rexamples, in the default library's release
const REXAMPLES = rLibraryFolder('rexamples');

describe('the managed R environment', () => {
  it("has R's base packages and the bridge's in its base, and R's recommended ones on its allow-list", () => {
    expect(R_BASE).toEqual(expect.arrayContaining(['base', 'stats', 'utils', 'bit64', 'nanotime', 'bit', 'Rcpp', 'RcppCCTZ', 'zoo']));
    expect([...R_ALLOWED].sort()).toEqual(['MASS', 'Matrix', 'lattice', 'nlme', 'survival']);
  });

  it("holds no library's declaration in the assets' file", () => {
    expect(rEnvironment()).toEqual({ base: [...R_BASE], packages: [...R_ALLOWED], libraries: {} });
  });

  it('records what rexamples declares off the base: survival, MASS and nlme', () => {
    const environment = rEnvironment([readRLibrary(REXAMPLES)]);
    expect(environment.libraries.rexamples).toEqual(['survival', 'MASS', 'nlme']);
    expect(environment).toMatchObject({ base: [...R_BASE], packages: [...R_ALLOWED] });
    expect(isREnvironment(JSON.parse(JSON.stringify(environment)))).toBe(true);
    expect(isREnvironment({ base: [], packages: [], libraries: { a: [1] } })).toBe(false);
  });

  it('refuses a library that declares a package off the base and the allow-list, naming it', () => {
    expect(() => rEnvironment([{ name: 'mylib', packages: ['stats', 'MASS', 'ggplot2', 'dplyr'] }]))
      .toThrow("mylib's DESCRIPTION declares ggplot2, dplyr, which the R environment's allow-list (src/runtime.ts's R_RECOMMENDED) doesn't hold");
    expect(undeclarable({ base: [...R_BASE], packages: [...R_ALLOWED] }, ['utils', 'bit64', 'Matrix', 'zzz'])).toEqual(['zzz']);
  });

  it("lets a library's bricks load the base's packages and those it declares, with what R loads with them", () => {
    const base = ['Rcpp', 'RcppCCTZ', 'bit', 'bit64', 'lattice', 'nanotime', 'zoo'];
    expect(loadablePackages([])).toEqual(base);
    expect(loadablePackages(['stats', 'survival'])).toEqual(['Matrix', ...base, 'survival'].sort());
    expect(loadablePackages(['MASS', 'nlme'])).toEqual(['MASS', ...base, 'nlme'].sort());
  });
});
