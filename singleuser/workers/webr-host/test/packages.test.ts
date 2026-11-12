// The R the host puts on the search path for the assets' packages, the recommended ones and
// the bridge's: a URL under
// the assets for each, the packages R loads with one named before it, and the shims that mount a
// package the first time a brick loads it. test/webr.slow.test.ts runs it in webR itself.

import { describe, expect, it } from 'vitest';
import { packageFile, PACKAGES_FOLDER, packagesShim, SHIM_NAME, USE_PACKAGES } from '../src/packages.ts';
import { BRIDGE_PACKAGES } from '@microquant/r-bridge/packages';
import { R_ASSET_PACKAGES, R_DEPENDENCIES, R_PACKAGES, R_RECOMMENDED } from '../src/runtime.ts';

describe("the assets' R packages", () => {
  it('names each package under the assets, by the file webR\'s repository builds', () => {
    expect(packageFile({ name: 'survival', version: '3.8-12' })).toBe('survival_3.8-12.tgz');
    const r = packagesShim('https://app/webr/');
    for (const pkg of R_ASSET_PACKAGES) {
      expect(r).toContain(`"${pkg.name}" = "https://app/webr/${PACKAGES_FOLDER}${pkg.name}_${pkg.version}.tgz"`);
    }
  });

  it('names the packages R loads with one, so the host mounts them before it', () => {
    const r = packagesShim('/assets/');
    expect(r).toContain('"survival" = c("Matrix")');
    expect(r).toContain('"Matrix" = c("lattice")');
    expect(r).toContain('"lattice" = character()');
    expect(r).toContain('"nanotime" = c("bit64", "RcppCCTZ", "zoo")');
    // Every needed package is one the assets hold, so ensure() can mount it
    const held = new Set(R_ASSET_PACKAGES.map(({ name }) => name));
    expect(R_ASSET_PACKAGES.flatMap(({ needs }) => [...needs]).filter((name) => !held.has(name))).toEqual([]);
  });

  it('shims the ways a brick loads a package, and reaches base through bindings it took first', () => {
    const r = packagesShim('/assets/');
    for (const shim of ['shims$library', 'shims$require', 'shims$requireNamespace', 'shims[["::"]]', 'shims[[":::"]]',
      'shims$data', 'shims$loadNamespace', 'shims$attachNamespace', 'shims$system.file']) {
      expect(r).toContain(shim);
    }
    expect(r).toContain(`attach(shims, name = "${SHIM_NAME}", warn.conflicts = FALSE)`);
    // Nothing in the shims resolves a package through `::` itself, which would call them again
    expect(r.slice(r.indexOf('shims <- new.env'))).not.toMatch(/\w::/);
  });

  it("refuses, while a library's code runs, a package it didn't declare, by name, before mounting it", () => {
    const r = packagesShim('/assets/');
    const ensure = r.slice(r.indexOf('ensure <- function'), r.indexOf('shims <- new.env'));
    expect(ensure.indexOf('stop(sprintf("there is no package called')).toBeGreaterThan(-1);
    expect(ensure.indexOf('stop(sprintf("there is no package called')).toBeLessThan(ensure.indexOf('mount_with(name)'));
    expect(ensure).toContain('add %s to Imports in its DESCRIPTION');
    // The workspace's own code, "", loads any
    expect(r).toContain('scope <- list(library = "", allowed = character())');
    expect(r).toContain('use = use)');
    expect(USE_PACKAGES).toBe(`{ get(".mq_packages", envir = as.environment("${SHIM_NAME}"))$use(library, allowed); "" }`);
  });

  it('takes the packages it mounts, and answers "", as the host\'s evalRString needs', () => {
    expect(packagesShim('/assets/', [{ name: 'MASS', version: '7.3-66', needs: [] }])).toContain('urls <- c("MASS" = "/assets/packages/MASS_7.3-66.tgz")');
    expect(packagesShim('/assets/', [])).toContain('urls <- character()');
    expect(packagesShim('/assets/').trimEnd().endsWith('""\n}')).toBe(true);
  });

  it("holds each of the bridge's packages once, at the bridge's version", () => {
    expect(new Set(R_ASSET_PACKAGES.map(({ name }) => name)).size).toBe(R_ASSET_PACKAGES.length);
    const held = new Map(R_ASSET_PACKAGES.map(({ name, version }) => [name, version]));
    for (const { name, version } of BRIDGE_PACKAGES) {
      expect(held.get(name), name).toBe(version);
    }
    expect(R_RECOMMENDED.map(({ name }) => name)).toContain('lattice');
  });

  it('lists the assets\' packages in the runtime, which the bundle\'s runtime lock copies', () => {
    const listed = new Map(R_PACKAGES.map(({ name, version }) => [name, version]));
    for (const { name, version } of R_ASSET_PACKAGES) {
      expect(listed.get(name)).toBe(version);
    }
    // In R's C collation, as installed.packages() gives them
    expect([...R_PACKAGES].map(({ name }) => name)).toEqual([...R_PACKAGES].map(({ name }) => name).sort());
  });

  it("pins R's packages in the runtime's dependencies, and no brick library, which comes with Start", () => {
    expect(R_DEPENDENCIES).toEqual(R_PACKAGES);
    expect(R_DEPENDENCIES.map(({ name }) => name)).not.toContain('rexamples');
    expect([...R_DEPENDENCIES].map(({ name }) => name)).toEqual([...R_DEPENDENCIES].map(({ name }) => name).sort());
  });
});
