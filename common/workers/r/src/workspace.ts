// The R library of a workspace in format 4, from the workspace's files by their paths from its
// root, without R or Node: an R package in logicbricks/r/<library>/, named by settings.json's
// library.r, which defaults to library.python when that's letters and digits alone. Its package
// is read as any R library's folder is (rLibraryOfFiles), and checked against the workspace's own
// files:
// - its DESCRIPTION's Package must be the library's name, since the app's ids name its bricks by it;
// - renv.json, where the workspace has one, declares the packages the bricks load, which the app
//   reads for the library: the library's packages are renv.json's. The DESCRIPTION stays, for R's
//   own tools, and what its Depends and Imports require, and its Version, should agree with
//   renv.json and settings.json. Where they don't, the library still reads, and the mismatches say
//   where, for the app to warn of.
// A format-3 workspace's R libraries, in r/ or r/<name>/, are R packages too, which
// rLibraryOfFiles reads from their folders as before.

import type { RLibrary } from '@microquant/contracts/runtime-worker';
import {
  libraryNames, readRenv, readSettings, renvOfRequirements, RENV_FILE, rLibraryFolder, SETTINGS_FILE, type REnvironment, type WorkspaceSettings,
} from '@microquant/contracts/repo-layout';
import { declaredRequirements, readDescription } from './description.ts';
import { rLibraryOfFiles } from './library-files.ts';

/** A workspace's file: its text, or its bytes in UTF-8. */
type WorkspaceFile = string | Uint8Array;

/** A format-4 workspace's R library, with what it was checked against. */
export interface WorkspaceRLibrary {
  /** The library, as a worker gets it, with renv.json's packages where the workspace has one. */
  library: RLibrary;
  /** Its folder in the workspace, `logicbricks/r/<library>/`. */
  folder: string;
  /** renv.json's declaration, where the workspace has one. */
  renv?: REnvironment;
  /** Where its DESCRIPTION doesn't agree with renv.json or settings.json, each a sentence. Empty when it does. */
  mismatches: string[];
}

const textOf = (file: WorkspaceFile | undefined): string | undefined =>
  file === undefined || typeof file === 'string' ? file : new TextDecoder().decode(file);

/**
 * The R library of the format-4 workspace whose files are `files`, by their paths from its root,
 * such as `settings.json`, `renv.json` and `logicbricks/r/rexamples/DESCRIPTION`, or undefined for
 * a workspace with no R library: no DESCRIPTION in its R library's folder. `where` names the
 * workspace in errors. Throws where settings.json or renv.json isn't as the format has it, where
 * settings.json names no R library and logicbricks/r/ holds one, where the DESCRIPTION's Package
 * isn't the library's name, and as rLibraryOfFiles throws for the package.
 */
export function rLibraryOfWorkspace(files: ReadonlyMap<string, WorkspaceFile>, where = ''): WorkspaceRLibrary | undefined {
  const at = (path: string): string => (where === '' ? path : `${where}/${path}`);
  const settingsText = textOf(files.get(SETTINGS_FILE));
  const settings: WorkspaceSettings | undefined = settingsText === undefined ? undefined : readSettings(settingsText);
  const name = libraryNames(settings).r;
  if (name === undefined) {
    if ([...files.keys()].some((path) => /^logicbricks\/r\/[^/]+\/DESCRIPTION$/u.test(path))) {
      throw new Error(`${at(SETTINGS_FILE)} names no R library, and its Python library's name isn't one: name it in library.r`);
    }
    return undefined;
  }
  const folder = rLibraryFolder(name);
  if (!files.has(`${folder}DESCRIPTION`)) {
    return undefined;
  }
  const own = new Map([...files].filter(([path]) => path.startsWith(folder)).map(([path, file]) => [path.slice(folder.length), file] as const));
  const library = rLibraryOfFiles(own, at(folder.slice(0, -1)));
  if (library.name !== name) {
    throw new Error(`${at(`${folder}DESCRIPTION`)}'s Package is ${library.name}, and ${at(SETTINGS_FILE)} names the R library ${name}`);
  }
  const renvText = textOf(files.get(RENV_FILE));
  const renv = renvText === undefined ? undefined : readRenv(renvText);
  const mismatches = descriptionDisagreements({ ...(settings !== undefined && { settings }), ...(renv !== undefined && { renv }) }, textOf(own.get('DESCRIPTION'))!)
    .map(disagreementText);
  return {
    library: renv === undefined ? library : { ...library, packages: Object.keys(renv.packages ?? {}) },
    folder,
    ...(renv !== undefined && { renv }),
    mismatches,
  };
}

/**
 * Where a DESCRIPTION's Depends and Imports don't agree with renv.json: R's floor, and each
 * package beyond R's base ones, with its floor or `*`, as renvOfRequirements reads them. Each is a
 * sentence, and they're empty when the two agree.
 */
export function renvMismatches(renv: REnvironment, description: string): string[] {
  return descriptionDisagreements({ renv }, description).map(disagreementText);
}

/**
 * Where an R library's DESCRIPTION doesn't agree with a format-4 workspace's own files:
 * renv.json's `r`, or one of its `packages`, beside what the DESCRIPTION's Depends and Imports
 * require, or settings.json's `version` beside its Version.
 */
export interface DescriptionDisagreement {
  /** The workspace's file that declares it. */
  file: typeof RENV_FILE | typeof SETTINGS_FILE;
  /** The package, for renv.json's `packages`; none for renv.json's `r` and settings.json's `version`. */
  package?: string;
  /** The file's value, such as `>=4.4` or `1.5.0`: none where it has none. */
  declared?: string;
  /** The DESCRIPTION's, such as `>=4.3` or `1.4.0`: none where it has none. */
  described?: string;
}

/**
 * Where the DESCRIPTION whose text is `description` doesn't agree with a workspace's renv.json
 * and settings.json, those given: the version first, then R's floor, then each package beyond R's
 * base ones, by name, as renvOfRequirements reads them, with its floor or `*`. Empty when
 * they agree. Throws for a Depends or Imports that names a package R wouldn't take.
 */
export function descriptionDisagreements(
  { settings, renv }: { settings?: WorkspaceSettings; renv?: REnvironment }, description: string,
): DescriptionDisagreement[] {
  const fields = readDescription(description);
  const found: DescriptionDisagreement[] = [];
  const pair = (declared: string | undefined, described: string | undefined) => ({
    ...(declared !== undefined && { declared }), ...(described !== undefined && { described }),
  });
  if (settings?.version !== undefined && settings.version !== fields.Version) {
    found.push({ file: SETTINGS_FILE, ...pair(settings.version, fields.Version) });
  }
  if (renv !== undefined) {
    const described = renvOfRequirements(declaredRequirements(fields));
    if ((renv.r ?? '') !== (described.r ?? '')) {
      found.push({ file: RENV_FILE, ...pair(renv.r, described.r) });
    }
    const declared = renv.packages ?? {};
    const required = described.packages ?? {};
    for (const name of [...new Set([...Object.keys(declared), ...Object.keys(required)])].sort()) {
      if (declared[name] !== required[name]) {
        found.push({ file: RENV_FILE, package: name, ...pair(declared[name], required[name]) });
      }
    }
  }
  return found;
}

// A disagreement as a sentence, in English, as the library's mismatches say it
function disagreementText({ file, package: name, declared, described }: DescriptionDisagreement): string {
  if (file === SETTINGS_FILE) {
    return `DESCRIPTION's Version is ${described ?? 'none'}, and settings.json's version ${declared ?? 'none'}`;
  }
  return name === undefined
    ? `renv.json's r is ${declared ?? 'none'}, and DESCRIPTION's Depends requires R ${described ?? 'with no version'}`
    : `${name}: renv.json's packages have ${declared ?? 'none'}, and DESCRIPTION's Depends and Imports ${described ?? 'none'}`;
}
