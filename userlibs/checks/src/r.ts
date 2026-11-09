// The R libraries' own checks: each library's testthat tests, run in webR with a stand-in
// for testthat (testthat.R), since webR has no testthat, and with R's recommended packages, which
// the webR host mounts on a brick's first library(), and its bricks' metadata, which the
// app reads from their roxygen tags when it's built, against what R's describe() gives for them.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RBridge, RSession } from '@microquant/r-bridge';
import type { RLibrary } from '@microquant/r-bridge/library';
import { readRLibrary } from '@microquant/r-bridge/read-library';
import { packagesShim } from '@microquant/webr-host';
import { packageAssets } from '@microquant/webr-host/packages';
import { LIBRARY_ROOT, libraryFolders, R_LIBRARIES_FOLDER, rPackageName } from './samples.ts';

/** The R libraries of a library's root, in either layout (libraryFolders()), by name. */
export const rLibraries = (root = LIBRARY_ROOT): RLibrary[] => libraryFolders(root, R_LIBRARIES_FOLDER).map(readRLibrary)
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** The folder of the R library `library` in a library's root, by its package's name. */
export function rLibraryFolder(root: string, library: string): string {
  const folder = libraryFolders(root, R_LIBRARIES_FOLDER).find((candidate) => rPackageName(candidate) === library);
  if (folder === undefined) throw new Error(`${root} has no R library ${library}`);
  return folder;
}

/**
 * Puts the webR host's shims on webR's search path, as its Start does in the app, so that a brick's
 * or a test's library(survival), or survival::, mounts the package from the webR host's build
 * cache, which packageAssets() downloads into the first time.
 */
export async function mountRPackages(webR: RSession): Promise<void> {
  await webR.evalRString(packagesShim(packageAssets()));
}

/** A test's outcome: its file, its name, and its failures' messages, none when it passed. */
export interface RTestOutcome {
  file: string;
  test: string;
  failures: string[];
}

const TESTTHAT = readFileSync(fileURLToPath(new URL('./testthat.R', import.meta.url)), 'utf8');

const strings = (values: string[]) => ({ type: 'character' as const, names: null, values });

/** A library's tests/testthat/ files, test-*.R, by name, with their text. */
export function testFiles(root: string, library: string): { path: string; text: string }[] {
  const folder = join(rLibraryFolder(root, library), 'tests', 'testthat');
  return readdirSync(folder).filter((file) => /^test.*\.R$/.test(file)).sort()
    .map((file) => ({ path: `tests/testthat/${file}`, text: readFileSync(join(folder, file), 'utf8') }));
}

/**
 * Runs a library's tests in webR, with the bridge loaded: attaches the library's package code, puts
 * its bricks where its brick() finds them, under the option <name>.bricks, and runs each test file.
 */
export async function runRTests(webR: RSession, bridge: RBridge, library: RLibrary, root = LIBRARY_ROOT): Promise<RTestOutcome[]> {
  await bridge.attachLibrary(library);
  await webR.evalRString(
    `{
      folder <- file.path(tempdir(), name, "bricks")
      for (i in seq_along(paths)) {
        file <- file.path(folder, paste0(gsub(".", "/", paths[[i]], fixed = TRUE), ".R"))
        dir.create(dirname(file), recursive = TRUE, showWarnings = FALSE)
        writeLines(codes[[i]], file)
      }
      options(stats::setNames(list(folder), paste0(name, ".bricks")))
      ""
    }`,
    { env: { name: library.name, paths: strings(library.bricks.map(({ path }) => path)), codes: strings(library.bricks.map(({ code }) => code)) } },
  );
  await webR.evalRString(`{ eval(parse(text = source, keep.source = FALSE), globalenv()); "" }`, { env: { source: TESTTHAT } });
  const files = testFiles(root, library.name);
  const text = await webR.evalRString('run_tests(paths, texts)', {
    env: { paths: strings(files.map(({ path }) => path)), texts: strings(files.map(({ text }) => text)) },
  });
  return JSON.parse(text) as RTestOutcome[];
}
