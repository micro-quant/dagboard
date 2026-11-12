// The lock, `.dagboard/lock.json`: the repo's format and edition, whether it's a backup's, the
// libraries the dagboards use, the runtime lock, the pins of the widget packages from npm, the git
// libraries' commits the dagboards pin, and the environment release.

import { toJson, type JsonObject, type JsonValue } from '@bufbuild/protobuf';
import { isEnvironmentRelease, pinnedCommitsJson, readPinnedCommits, type PinnedCommit } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { RuntimeDescriptorSchema, type RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import { parsePackageRef, widgetFilesSha256, type WidgetPin } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { isObject } from '../../json.ts';
import { canonicalJson, compare, invalid, parseJson } from '../files.ts';
import { EDITION, runtimeKey, type BundleHeader } from '../format.ts';
import { layoutError, readMessage, runtimeRef, withRuntimeIds } from './encoding.ts';
import { format4Unwritten, isFormat4, lockText, newerFormat, READ_FORMAT, REPO_FORMAT } from './layout.ts';
import { LOCK } from './paths.ts';

export { READ_FORMAT, REPO_FORMAT };

/** The oldest format version of the repo layout, which the app reads forever. */
const FIRST_REPO_FORMAT = 2;

/**
 * The libraries the dagboards use, with their versions where the app knows them, the runtime lock,
 * the pin of each widget package from npm the repo carries, and the git libraries' commits
 * the dagboards pin.
 */
export interface RepoLock {
  libraries: { name: string; version?: string }[];
  runtimes: RuntimeDescriptor[];
  /** Default: none. */
  widgets?: LockedWidget[];
  /** Each with its tree when the repo's pack carries its git objects. Default: none. */
  commits?: PinnedCommit[];
  /** The release of the managed Python environment it runs on, such as `py-2026.10`. Default: none, as before releases had names. */
  environment?: string;
}

/**
 * A widget package's pin in the lock: one from npm, by its name, version, reference there
 * and the SHA-256 of its files as its folder holds them (widgetFilesSha256), so another device
 * knows the folder is that package. An earlier export's pin, of the package file it kept,
 * has the file's SHA-256, and a reference only for a package from a source.
 */
export type LockedWidget = WidgetPin & { ref?: string };

/**
 * `ref` when it's the reference of the package and version `pin` names at a source, as the lock
 * keeps it, such as `npm:@acme/candlestick@1.2.0` (npmRef), and undefined otherwise.
 */
export function refOf(pin: Pick<WidgetPin, 'name' | 'version'>, ref: string | undefined): string | undefined {
  const named = ref === undefined ? undefined : parsePackageRef(ref);
  return named?.name === pin.name && named.version === pin.version ? ref : undefined;
}

/** The lock's pin of a widget package from a source, by `ref`, such as `npm:@acme/candlestick@1.2.0`, and its files. */
export async function lockedWidget(pkg: WidgetPackage, ref: string): Promise<LockedWidget> {
  const { name, version } = pkg.manifest;
  return { name, version, sha256: await widgetFilesSha256(pkg), ref };
}

/**
 * The lock, in `.dagboard/lock.json`: its libraries by name, its runtimes in id order, the widget
 * packages' pins by name, each with its reference where it has one, and the pinned commits by repo
 * and commit, each when there are any, the environment release where it has one, and `backup` for
 * a whole workspace's export. Throws INVALID_ARGUMENT for two runtimes with one id, two packages
 * with one name, a reference that isn't its package's, a pinned commit pinnedCommitsJson refuses,
 * or an environment release that isn't one's name.
 */
export function lockFile({ libraries, runtimes, widgets = [], commits = [], environment }: RepoLock, edition = EDITION, backup = false): Uint8Array {
  if (environment !== undefined && !isEnvironmentRelease(environment)) {
    throw invalid(`${JSON.stringify(environment)} isn't an environment release, such as "py-2026.10"`);
  }
  const sorted = lockedRuntimesJson(runtimes);
  const pins = sortedWidgetPins(widgets);
  return canonicalJson({
    format: REPO_FORMAT, edition, ...(backup && { backup: true }), ...(environment !== undefined && { environment }),
    libraries: [...libraries].sort((a, b) => compare(a.name, b.name)).map(({ name, version }) => ({ name, ...(version !== undefined && { version }) })),
    runtimes: sorted,
    ...(pins.length > 0 && { widgets: pins.map(({ name, version, sha256, ref }) => ({ name, version, sha256, ...(ref !== undefined && { ref }) })) }),
    ...(commits.length > 0 && { commits: layoutError(() => pinnedCommitsJson(commits)) as unknown as JsonValue }),
  });
}

// The runtimes as the lock lists them, in id order, each id its ref. Throws INVALID_ARGUMENT for
// two runtimes with one id
function lockedRuntimesJson(runtimes: readonly RuntimeDescriptor[]): JsonObject[] {
  const keys = new Set<string>();
  return [...runtimes].sort((a, b) => compare(runtimeKey(a.id), runtimeKey(b.id))).map((runtime) => {
    if (keys.has(runtimeKey(runtime.id))) {
      throw invalid(`the repo has two runtimes ${JSON.stringify(runtimeKey(runtime.id))}`);
    }
    keys.add(runtimeKey(runtime.id));
    const json = toJson(RuntimeDescriptorSchema, runtime) as JsonObject;
    return runtime.id === undefined ? json : { ...json, id: runtimeRef(runtime.id) };
  });
}

// The widget packages' pins by name. Throws INVALID_ARGUMENT for two packages with one name, or a
// reference that isn't its package's
function sortedWidgetPins(widgets: readonly LockedWidget[]): LockedWidget[] {
  const pins = [...widgets].sort((a, b) => compare(a.name, b.name));
  pins.forEach((pin, i) => {
    if (i > 0 && pins[i - 1]!.name === pin.name) {
      throw invalid(`the repo has two widget packages ${JSON.stringify(pin.name)}`);
    }
    if (pin.ref !== undefined && refOf(pin, pin.ref) === undefined) {
      throw invalid(`the widget package ${pin.name} ${pin.version} has the reference ${JSON.stringify(pin.ref)}, which names another package or version`);
    }
  });
  return pins;
}

/**
 * A lock's format, edition, whether it's a backup's, libraries, runtimes, widget packages' pins,
 * pinned commits and environment release.
 * Throws FAILED_PRECONDITION for a newer format than `newest`, and INVALID_ARGUMENT for a file that
 * isn't a lock.
 * @param newest the newest format to read: READ_FORMAT, or REPO_FORMAT where the app would write
 * the workspace back, as the folder it's kept in
 */
export function readLock(bytes: Uint8Array, newest: number = READ_FORMAT): RepoLock & { format: number; edition: string; backup: boolean } {
  const json = parseJson(LOCK, bytes);
  if (!isObject(json) || typeof json.format !== 'number' || !Number.isSafeInteger(json.format) || json.format < FIRST_REPO_FORMAT) {
    throw invalid(`${LOCK}: format must be a whole number from ${FIRST_REPO_FORMAT}`);
  }
  if (json.format > READ_FORMAT) {
    throw newerFormat(json.format);
  }
  if (json.format > newest) {
    throw new RpcError(Code.FAILED_PRECONDITION, format4Unwritten('the workspace'));
  }
  const libraries = readLockedLibraries(lockList(json, 'libraries'));
  const runtimes = readLockedRuntimes(lockList(json, 'runtimes'));
  const widgets = readLockedWidgets(lockList(json, 'widgets'));
  const commits = layoutError(() => readPinnedCommits(json.commits), `${LOCK}: `);
  if (json.environment !== undefined && (typeof json.environment !== 'string' || !isEnvironmentRelease(json.environment))) {
    throw invalid(`${LOCK}: environment must name an environment release, such as "py-2026.10"`);
  }
  return {
    format: json.format, edition: typeof json.edition === 'string' ? json.edition : '', backup: json.backup === true, libraries, runtimes,
    ...(widgets.length > 0 && { widgets }), ...(commits.length > 0 && { commits }),
    ...(json.environment !== undefined && { environment: json.environment as string }),
  };
}

// The list a lock keeps under `name`, or none. Throws INVALID_ARGUMENT for a value that isn't a list
function lockList(json: JsonObject, name: string): JsonValue[] {
  const value = json[name] ?? [];
  if (!Array.isArray(value)) {
    throw invalid(`${LOCK}: ${name} must be a list`);
  }
  return value;
}

// A lock's libraries, each with its version where it has one
function readLockedLibraries(entries: JsonValue[]): RepoLock['libraries'] {
  return entries.map((entry, i) => {
    if (!isObject(entry) || typeof entry.name !== 'string' || (entry.version !== undefined && typeof entry.version !== 'string')) {
      throw invalid(`${LOCK}: libraries[${i}] must be {"name", "version"}`);
    }
    return { name: entry.name, ...(entry.version !== undefined && { version: entry.version as string }) };
  });
}

// A lock's runtimes, each id from either form. Throws INVALID_ARGUMENT for one without an id, or
// with one another runtime has
function readLockedRuntimes(entries: JsonValue[]): RuntimeDescriptor[] {
  const keys = new Set<string>();
  return entries.map((entry, i) => {
    const where = `${LOCK}: runtimes[${i}]`;
    const runtime = readMessage(RuntimeDescriptorSchema, isObject(entry) ? withRuntimeIds(entry, 'id', where) : entry, where);
    if (runtime.id === undefined || keys.has(runtimeKey(runtime.id))) {
      throw invalid(`${LOCK}: runtimes[${i}] has no id, or one another runtime has`);
    }
    keys.add(runtimeKey(runtime.id));
    return runtime;
  });
}

// A lock's widget packages' pins. Throws INVALID_ARGUMENT for one that isn't a pin, has the name of
// another, or a reference that isn't its package's
function readLockedWidgets(entries: JsonValue[]): LockedWidget[] {
  const names = new Set<string>();
  return entries.map((entry, i) => {
    if (!isObject(entry) || typeof entry.name !== 'string' || typeof entry.version !== 'string' || typeof entry.sha256 !== 'string'
      || !/^[0-9a-f]{64}$/.test(entry.sha256) || names.has(entry.name)) {
      throw invalid(`${LOCK}: widgets[${i}] must be {"name", "version", "sha256"}, with a SHA-256 in lower-case hex, and a name no other package has`);
    }
    if (entry.ref !== undefined && (typeof entry.ref !== 'string' || refOf({ name: entry.name, version: entry.version }, entry.ref) === undefined)) {
      throw invalid(`${LOCK}: widgets[${i}]'s "ref" must be its package's reference, npm:${entry.name}@${entry.version}`);
    }
    names.add(entry.name);
    return { name: entry.name, version: entry.version, sha256: entry.sha256, ...(entry.ref !== undefined && { ref: entry.ref as string }) };
  });
}

/**
 * A lock's header: the format and edition, and whether it's a backup's, without the lock, as a peek
 * gives them, and a repo without a lock has its layout's format. Throws as readLock does.
 */
export function peekRepo(files: Map<string, Uint8Array>): BundleHeader & { backup: boolean } {
  const lock = files.get(LOCK);
  if (lock === undefined) {
    return { formatVersion: isFormat4(files.keys(), lockText(lock)) ? READ_FORMAT : REPO_FORMAT, edition: '', build: '', backup: false };
  }
  const json = parseJson(LOCK, lock);
  const format = isObject(json) ? json.format : undefined;
  if (typeof format !== 'number' || !Number.isSafeInteger(format) || format < FIRST_REPO_FORMAT) {
    throw invalid(`${LOCK}: format must be a whole number from ${FIRST_REPO_FORMAT}`);
  }
  return {
    formatVersion: format, edition: isObject(json) && typeof json.edition === 'string' ? json.edition : '', build: '', backup: isObject(json) && json.backup === true,
  };
}
