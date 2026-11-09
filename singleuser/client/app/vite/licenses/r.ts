// The R part, with the webR host's assets in the build: webR's runtime, R's and the R packages a
// brick loads, with their licence texts, which the assets hold, and where their source is.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST, packageLicenseFile, R_PACKAGE_FILES } from '@microquant/webr-host/plan';
import { entryFor, RUNTIMES } from '../allowed-licenses.ts';
import { grouped, text, type Section } from './text.ts';

/** Where webR's and R's sources are, for a version. */
const R_SOURCES = {
  webR: (version: string) => `https://github.com/r-wasm/webr/tree/v${version}`,
  R: (version: string) => `https://cran.r-project.org/src/base/R-${version.split('.')[0]}/R-${version}.tar.gz`,
};

/** The R section, for the webR host's assets in `assets`, with what the check refuses, or undefined when there are none. */
export function rSection(assets: string): { r: string; refused: string[] } | undefined {
  const manifest = join(assets, MANIFEST);
  if (!existsSync(manifest)) return undefined;
  const { webr, r } = JSON.parse(readFileSync(manifest, 'utf8')) as { webr: string; r: string };
  const refused: string[] = [];
  const section = (name: string, version: string, title: string, source: string, file: string): Section => {
    const entry = entryFor(RUNTIMES, name, version);
    if (entry === undefined) refused.push(`${name} ${version}: a runtime that RUNTIMES doesn't name by its version`);
    return { header: [title, `License: ${entry?.license ?? 'not allowed'}`, `Source: ${source}`], text: text(readFileSync(join(assets, file), 'utf8')), shared: true };
  };
  return {
    r: grouped([
      section('webR', webr, `webR ${webr}, which runs R in WebAssembly`, R_SOURCES.webR(webr), 'LICENSE.md'),
      section('R', r, `R ${r}, with its base packages, as webR ${webr} builds it`, R_SOURCES.R(r), 'R-COPYING'),
      // R's packages, which a brick's first library() mounts from the assets: the recommended ones
      // and the R bridge's own
      ...R_PACKAGE_FILES.map((pkg) =>
        section(
          pkg.name,
          pkg.version,
          `${pkg.name} ${pkg.version}, an R package a brick loads with library(${pkg.name}), as webR's package repository builds it`,
          pkg.source,
          packageLicenseFile(pkg),
        ),
      ),
    ]),
    refused,
  };
}
