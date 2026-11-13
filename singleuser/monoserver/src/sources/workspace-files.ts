// What makes a place a dagboard workspace, which the app adds as a source: at least one of a
// workspace's own files, its lock in `.dagboard/`, a pyproject.toml with a [tool.bricks] table,
// a dagboard in `dagboards/`, or workspace format 4's own files (repo/layout.ts). A repo of plain code has none of them, nor has an empty folder, so
// neither is added as a source: plain code is converted into a dagboard instead, and an empty
// folder may still keep the workspace, as its storage.
//
// And what a workspace's lock says of the environment it was made in, the release and the
// packages of each runtime, and what its R libraries' DESCRIPTIONs require of R, which an add
// compares with the workspace's (sources.ts). A workspace keeps R libraries in `r/`, which is one
// R package, with its DESCRIPTION, or holds one in each of its folders, `r/<name>/`, as the
// libraries' release lays them out, and format 4 keeps its R library in `logicbricks/r/<name>/`,
// named by its settings.json. The app reads their DESCRIPTIONs only to compare them, and
// keeps them in no source's read, so a save into the source never touches them. Format 4
// declares what its R library needs in renv.json, where it has one, which the app reads in place
// of the DESCRIPTION, and says where the DESCRIPTION doesn't agree with it or with settings.json.

import { DAGBOARDS_FOLDER, DGB_EXTENSION, hasBricksTable, LOGICBRICKS_FOLDER, PYPROJECT, RENV_FILE } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { NOT_A_WORKSPACE, SOURCES_ERROR_DOMAIN } from '@microquant/contracts/sources';
import { declaredRequirements, readDescription, type RRequirement } from '@microquant/r-bridge/description';
import { descriptionDisagreements, type DescriptionDisagreement } from '@microquant/r-bridge/workspace';
import { decode, isFormat4, layoutTexts, LOCK, lockText, MARKER_FILES, readLock, repoLayout, type RepoLayout } from '../bundles/repo.ts';
import { bytesOf, findFile, ignored, listFiles, named, names, type FolderHandle } from '../store/folder/handles.ts';
import { messageOf } from '../errors.ts';

/** The environment a workspace's lock says it was made in. */
export interface LockedEnvironment {
  /** The managed Python environment's release, such as `py-2026.10`. Default: none, as before releases had names. */
  release?: string;
  /** Each runtime's packages, by its language, such as `python` or `r`, with their versions. */
  runtimes: { language: string; packages: { name: string; version: string }[] }[];
}

/**
 * What an R library of a workspace requires of R, as its DESCRIPTION's Depends and Imports say, or
 * in format 4, its renv.json, where the workspace has one.
 */
export interface RLibraryNeeds {
  /** Its DESCRIPTION's path, such as `r/DESCRIPTION`. */
  path: string;
  /** Its package's name, or its folder's, where its DESCRIPTION names none. */
  name: string;
  /** The packages it requires, with their versions where it names them, and R itself where Depends names it, or renv.json's `r`. */
  requires: RRequirement[];
  /** The file that declares what it requires, renv.json in format 4, where the workspace has one. Default: its DESCRIPTION. */
  declaredIn?: typeof RENV_FILE;
  /** In format 4, where its DESCRIPTION doesn't agree with renv.json and settings.json. Default: none. */
  mismatches?: DescriptionDisagreement[];
}

/** What a format-4 workspace declares beside its R library's DESCRIPTION: its renv.json and settings.json, those it has. */
export type RLibraryDeclarations = Pick<RepoLayout, 'renv' | 'settings'>;

/** The folder a workspace keeps its R libraries in. */
const R_FOLDER = 'r';
const DESCRIPTION = 'DESCRIPTION';
/** The most R libraries' DESCRIPTIONs the app reads of a source, and the most bytes of each. */
const R_LIBRARIES_LIMIT = 32;
const DESCRIPTION_LIMIT = 256 * 1024;

/**
 * The DESCRIPTIONs of a workspace's R libraries among its files' `paths`, sorted: `r/DESCRIPTION`,
 * where `r/` is one library, or else each `r/<name>/DESCRIPTION`, and format 4's, each
 * `logicbricks/r/<name>/DESCRIPTION`, up to the most the app reads. A reader of format 4 keeps the
 * one of the library its settings.json names.
 */
export function rDescriptionPaths(paths: Iterable<string>): string[] {
  const all = [...paths];
  const format4 = all.filter((path) => {
    const [top, folder, name, file, ...rest] = path.split('/');
    return top === LOGICBRICKS_FOLDER && folder === R_FOLDER && name !== undefined && !ignored(name) && file === DESCRIPTION && rest.length === 0;
  });
  if (all.includes(`${R_FOLDER}/${DESCRIPTION}`)) {
    return [`${R_FOLDER}/${DESCRIPTION}`, ...format4].slice(0, R_LIBRARIES_LIMIT);
  }
  return all
    .filter((path) => {
      const [folder, name, file, ...rest] = path.split('/');
      return folder === R_FOLDER && name !== undefined && !ignored(name) && file === DESCRIPTION && rest.length === 0;
    })
    .concat(format4)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, R_LIBRARIES_LIMIT);
}

/**
 * What the R library whose DESCRIPTION is at `path` requires, from its bytes. Throws
 * INVALID_ARGUMENT, naming the file, for a Depends or Imports that names a package R wouldn't take.
 */
function rLibraryNeeds(path: string, bytes: Uint8Array, format4?: RLibraryDeclarations): RLibraryNeeds {
  // A DESCRIPTION may be in Latin-1, as its Encoding says, and the fields read here are ASCII
  const text = new TextDecoder().decode(bytes);
  const description = readDescription(text);
  const folder = path.split('/').at(-2)!;
  try {
    const name = description.Package || folder;
    if (format4 === undefined) {
      return { path, name, requires: declaredRequirements(description) };
    }
    // Format 4 declares what the library needs in renv.json, which the app reads in place of the
    // DESCRIPTION, and the DESCRIPTION, kept for R's own tools, should agree with it
    const { renv, settings } = format4;
    const mismatches = descriptionDisagreements({ ...(renv !== undefined && { renv }), ...(settings !== undefined && { settings }) }, text);
    return {
      path, name, ...(renv === undefined ? { requires: declaredRequirements(description) } : { requires: renvRequirements(renv), declaredIn: RENV_FILE }),
      ...(mismatches.length > 0 && { mismatches }),
    };
  } catch (err) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${path}'s Depends or Imports: ${messageOf(err)}`);
  }
}

// What renv.json requires, as a DESCRIPTION's requirements say it: R's floor, and each package,
// with its floor where it names one
function renvRequirements({ r, packages = {} }: NonNullable<RepoLayout['renv']>): RRequirement[] {
  const floor = (value: string | undefined): Pick<RRequirement, 'version'> => {
    const [, version] = /^>=(\S+)$/u.exec(value ?? '') ?? [];
    return version === undefined ? {} : { version: { operator: '>=', version } };
  };
  return [
    ...(r === undefined ? [] : [{ name: 'R', ...floor(r) }]),
    ...Object.entries(packages).map(([name, value]) => ({ name, ...floor(value) })),
  ];
}

/**
 * What each of the R libraries whose DESCRIPTIONs `read` gives by path requires, in path order,
 * leaving out one too large to read: in format 4, `format4` gives the workspace's renv.json and
 * settings.json, which the library's needs are read from and its DESCRIPTION compared with.
 */
export async function readRLibraries(
  paths: readonly string[], read: (path: string, limit: number) => Promise<Uint8Array | undefined>, format4?: RLibraryDeclarations,
): Promise<RLibraryNeeds[]> {
  const found = await Promise.all(paths.map(async (path) => {
    const bytes = await read(path, DESCRIPTION_LIMIT);
    return bytes === undefined || bytes.length > DESCRIPTION_LIMIT ? [] : [rLibraryNeeds(path, bytes, format4)];
  }));
  return found.flat();
}

/** Whether a place's files, by path, are a workspace's: `pyproject` is its pyproject.toml's text, where it has one. */
function isWorkspace(paths: Iterable<string>, pyproject?: string): boolean {
  for (const path of paths) {
    if (path === LOCK || isDagboardFile(path)) {
      return true;
    }
  }
  return pyproject !== undefined && hasBricksTable(pyproject);
}

// A dagboard's file, directly in dagboards/
const isDagboardFile = (path: string): boolean =>
  path.startsWith(`${DAGBOARDS_FOLDER}/`) && path.endsWith(DGB_EXTENSION) && !path.slice(DAGBOARDS_FOLDER.length + 1).includes('/');

/** What a folder, on the device or in a drive, has of a workspace's files. */
interface WorkspaceFolder {
  /** Whether it's a workspace's (isWorkspace). */
  workspace: boolean;
  /** Whether it has nothing but what the sync leaves alone, such as hidden files. */
  empty: boolean;
  /** Its pyproject.toml's text, where it has one. */
  pyproject?: string;
  /** Its layout, where it's in format 4 (isFormat4): its library, as its settings.json names it, and what it declares. */
  layout?: RepoLayout;
  /** Its lock's bytes, where it has one. */
  lock?: Uint8Array;
  /** What its R libraries require, in path order: none where it has none. */
  rLibraries: RLibraryNeeds[];
}

/** What `folder` has of a workspace's files, in either format. Throws INVALID_ARGUMENT for format 4's files that the format refuses. */
export async function readWorkspaceFolder(folder: FolderHandle): Promise<WorkspaceFolder> {
  const found = await names(folder);
  const [markerFiles, lockFile, dagboards] = await Promise.all([
    Promise.all(MARKER_FILES.map((path) => (found.includes(path) ? findFile(folder, path) : undefined))), findFile(folder, LOCK), listFiles(folder, DAGBOARDS_FOLDER),
  ]);
  const markers = new Map<string, Uint8Array>();
  for (const [i, file] of markerFiles.entries()) {
    if (file !== undefined) {
      markers.set(MARKER_FILES[i]!, await bytesOf(file.handle));
    }
  }
  const lock = lockFile === undefined ? undefined : await bytesOf(lockFile.handle);
  const pyproject = markers.has(PYPROJECT) ? decode(PYPROJECT, markers.get(PYPROJECT)!) : undefined;
  // What tells format 4: its files at the top, anything in logicbricks/, or its lock
  const paths = [...markers.keys(), ...(found.includes(LOGICBRICKS_FOLDER) ? [`${LOGICBRICKS_FOLDER}/`] : []), ...(lock === undefined ? [] : [LOCK])];
  const layout = isFormat4(paths, lockText(lock)) ? repoLayout(paths, layoutTexts((path) => (path === LOCK ? lock : markers.get(path)))) : undefined;
  const workspace = layout !== undefined || isWorkspace([...(lock === undefined ? [] : [LOCK]), ...dagboards.map(({ path }) => path)], pyproject);
  const readDescription = async (path: string, limit: number) => {
    const file = await findFile(folder, path);
    return file === undefined || (await file.handle.getFile()).size > limit ? undefined : bytesOf(file.handle);
  };
  const rLibraries = layout !== undefined
    ? await readRLibraries(layout.names.r === undefined ? [] : [`${LOGICBRICKS_FOLDER}/${R_FOLDER}/${layout.names.r}/${DESCRIPTION}`], readDescription, layout)
    : workspace && found.includes(R_FOLDER) ? await readRLibraries(await rDescriptionsIn(folder), readDescription) : [];
  return {
    workspace, empty: found.length === 0 && lock === undefined,
    ...(pyproject !== undefined && { pyproject }), ...(layout !== undefined && { layout }), ...(lock !== undefined && { lock }), rLibraries,
  };
}

// The paths of the R libraries' DESCRIPTIONs in a folder's `r/`, without walking the libraries
async function rDescriptionsIn(folder: FolderHandle): Promise<string[]> {
  const own = await listFiles(folder, R_FOLDER);
  if (own.some(({ path }) => path === `${R_FOLDER}/${DESCRIPTION}`)) {
    return [`${R_FOLDER}/${DESCRIPTION}`];
  }
  let r: FolderHandle;
  try {
    r = await folder.getDirectoryHandle(R_FOLDER);
  } catch (err) {
    if (named(err, 'NotFoundError') || named(err, 'TypeMismatchError')) {
      return [];
    }
    throw err;
  }
  const libraries: string[] = [];
  for await (const entry of r.values()) {
    if (entry.kind === 'directory' && !ignored(entry.name)) {
      libraries.push(`${R_FOLDER}/${entry.name}/${DESCRIPTION}`);
    }
  }
  const present = await Promise.all(rDescriptionPaths(libraries).map(async (path) => ((await findFile(folder, path)) === undefined ? [] : [path])));
  return present.flat();
}

/**
 * The refusal of a place that isn't a workspace, `name` a repo's or a folder's name, which is
 * empty, or has `why`, or else none of a workspace's files.
 */
export function notAWorkspace(what: 'repo' | 'folder', name: string, { empty = false, why }: { empty?: boolean; why?: string } = {}): RpcError {
  const said = empty
    ? `${name} is empty`
    : (why ?? `${name} has none of a workspace's files: ${LOCK}, a ${PYPROJECT} with a [tool.bricks] table, a settings.json, or a dagboard in ${DAGBOARDS_FOLDER}/`);
  return new RpcError(Code.FAILED_PRECONDITION, `This ${what} isn't a dagboard workspace: ${said}`, [notAWorkspaceInfo(name)]);
}

/** The ErrorInfo a refusal of a place that isn't a workspace carries. */
export const notAWorkspaceInfo = (name: string) => ({
  '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: NOT_A_WORKSPACE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: name },
});

/** Whether `err` refuses a place that isn't a workspace. */
export const isNotAWorkspace = (err: unknown): boolean =>
  err instanceof RpcError && err.details.some((detail) => (detail as { reason?: unknown } | null)?.reason === NOT_A_WORKSPACE);

/**
 * What a workspace's lock says of its environment, or undefined without a lock, or for one the app
 * can't read, which the source's own read refuses, if it must. Throws FAILED_PRECONDITION for a
 * lock of a newer format than the app reads, as `newer` words it for the place.
 */
export function lockedEnvironment(bytes: Uint8Array | undefined, newer: (err: RpcError) => RpcError = (err) => err): LockedEnvironment | undefined {
  if (bytes === undefined) {
    return undefined;
  }
  try {
    const { environment, runtimes } = readLock(bytes);
    return {
      ...(environment !== undefined && { release: environment }),
      runtimes: runtimes.map(({ language, dependencies }) => ({ language, packages: dependencies.map(({ name, version }) => ({ name, version })) })),
    };
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.FAILED_PRECONDITION) {
      throw newer(err);
    }
    return undefined;
  }
}
