// The default library a dagboard was built with: the version of the library's
// packages that the runtime lock of the bundle it came from names, which an import keeps beside the
// dagboard, and, when it's older than the app's, the library bricks the dagboard uses that the
// releases since changed or removed, from the record of the releases the app ships
// (library-releases.json, beside this module). The record ends at the last release that the
// app's environment built in, version 1.4.11: the libraries come from the default sources after it,
// at the release tag the app starts them at, so the app's version is that tag's, and a note for a
// newer one lists the changes the record holds, and says it can't list them all.
//
// The store keeps the version under builtWithKey() (store/service.ts). It goes with the dagboard, as
// its picture does: a delete deletes it, a copy into another source copies it, and an import that writes the
// dagboard writes it, or deletes it when the bundle's lock names no version of the library. A
// version is the library's, YYYY.M.N up to 2026.10.1 and X.Y.Z from 1.0.0 (parseLibraryVersion):
// one that isn't, such as the 0.1.0 of the packages before the library's releases, says
// nothing. The note orders versions by their place in the releases, and shows none for a
// version they don't hold, unless it's older than all of them.

import type { JsonObject } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import type { RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import {
  compareLibraryVersions, libraryTagVersion, parseLibraryVersion, storedLibraryBrick, type LibraryNote,
} from '@microquant/contracts/sources';
import releases from './library-releases.json' with { type: 'json' };
import type { ObjectKey, ObjectStore, SaveRequest } from '../store/object-store.ts';
import { builtWithKey, DAGBOARD } from '../store/service.ts';
import { compare } from './files.ts';
import { bricksOf } from './format.ts';
import { stored } from './workspace/context.ts';

/** The bricks one release of the library added, changed and removed since the one before, by id, `<library>/<module.path>`. */
export interface LibraryRelease {
  version: string;
  /** The release before it, or null for the first. */
  previous: string | null;
  bricks: { added: string[]; changed: string[]; removed: string[] };
}

/** The library's releases, as the libraries' release script recorded them (`library-releases/1`). */
export interface LibraryReleases {
  /** The library's packages, by distribution, which a runtime lock lists with their versions. */
  libraries: string[];
  /** Where a release's notes are, with `{version}` for its version as its tag spells it (libraryTagVersion). */
  notes?: string;
  /** Oldest first. */
  releases: LibraryRelease[];
}

/** The releases the app ships. */
export const LIBRARY_RELEASES: LibraryReleases = releases;

/**
 * The library's version that `runtimes`, a runtime lock, names: the oldest of the library's
 * packages among their dependencies, or undefined when they name none.
 */
export function libraryVersion(runtimes: readonly RuntimeDescriptor[], { libraries } = LIBRARY_RELEASES): string | undefined {
  const versions = runtimes
    .flatMap(({ dependencies }) => dependencies)
    .filter(({ name, version }) => libraries.includes(name) && parseLibraryVersion(version) !== undefined)
    .map(({ version }) => version);
  return versions.sort(compareLibraryVersions)[0];
}

/**
 * The library's version that the default sources `pins` start a workspace at: the oldest of their
 * release tags that's a library version, such as v1.4.11's 1.4.11, or undefined when none is.
 */
export function pinnedLibraryVersion(pins: readonly { ref: string }[]): string | undefined {
  return pins.map(({ ref }) => ref.replace(/^v(?=\d)/u, '')).filter((version) => parseLibraryVersion(version) !== undefined).sort(compareLibraryVersions)[0];
}

/** What keeps `version` as the one dagboard `id` was built with, or, without one, forgets it. */
export function builtWithWrite(id: string, version: string | undefined): { save: SaveRequest[]; delete: ObjectKey[] } {
  const key = builtWithKey(id);
  return version === undefined
    ? { save: [], delete: [key] }
    : { save: [{ type: key.type, id: key.id, object: { '@type': key.type, library: version } }], delete: [] };
}

/** The version dagboard `id` was built with, as the store keeps it, if it does. */
async function builtWith(store: ObjectStore, id: string): Promise<string | undefined> {
  const key = builtWithKey(id);
  let object: JsonObject | null;
  try {
    object = (await store.get(key.type, key.id)).object;
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
      return undefined;
    }
    throw err;
  }
  return typeof object?.library === 'string' && parseLibraryVersion(object.library) !== undefined ? object.library : undefined;
}

/**
 * The note for a dagboard built with the library's version `built`, which uses the bricks `bricks`,
 * in an app whose library is `app`, or null when `built` isn't older. It names the library bricks
 * among `bricks` that the releases after `built`, up to `app`, changed or removed, and says whether
 * the releases tell all of them: they do from the first release after `built` whose previous
 * release is `built`, up to `app`. The releases order the versions, and the note needs both in
 * them, but for a `built` older than every release they hold, or an `app` newer than all of them,
 * whose changes they can't all tell.
 */
export function libraryNote(built: string, bricks: Iterable<string>, app: string, { notes, releases: listed } = LIBRARY_RELEASES): LibraryNote | null {
  const at = (version: string) => listed.findIndex((release) => release.version === version);
  const first = listed[0]?.version;
  const last = listed.at(-1)?.version;
  // An app newer than every release the record holds reads it to its end, and can't say all
  const beyond = at(app) === -1 && last !== undefined && parseLibraryVersion(app) !== undefined && compareLibraryVersions(app, last) > 0;
  const [from, to] = [at(built), beyond ? listed.length - 1 : at(app)];
  const before = from === -1 && first !== undefined && parseLibraryVersion(built) !== undefined && compareLibraryVersions(built, first) < 0;
  if (to === -1 || (from === -1 && !before) || from >= to) {
    return null;
  }
  const since = listed.slice(from + 1, to + 1);
  const complete = !beyond && from !== -1 && since[0]!.previous === built;
  // The releases name a brick `<library>/<module.path>`, and the note by the id the dagboard has
  const used = new Map<string, string>([...bricks].flatMap((id) => {
    const brick = storedLibraryBrick(id);
    return brick === undefined ? [] : [[`${brick.library}/${brick.path}`, id] as const];
  }));
  const touched = (kind: 'changed' | 'removed') =>
    [...new Set(since.flatMap((release) => release.bricks[kind]).flatMap((id) => used.get(id) ?? []))].sort(compare);
  const removed = touched('removed');
  return {
    built, app, changed: touched('changed').filter((id) => !removed.includes(id)), removed, complete,
    ...(notes !== undefined && { notes: notes.replaceAll('{version}', libraryTagVersion(app)) }),
  };
}

/**
 * The note for dagboard `id` of `store` in an app whose library is `app`, or null when it wasn't
 * built with an older library. Throws NOT_FOUND when the store has no such dagboard.
 */
export async function dagboardLibraryNote(store: ObjectStore, id: string, app: string | undefined, releases = LIBRARY_RELEASES): Promise<LibraryNote | null> {
  const dagboard = stored(DagboardSchema, DAGBOARD, (await store.get(DAGBOARD, id)).object);
  const built = await builtWith(store, id);
  return built === undefined || app === undefined ? null : libraryNote(built, dagboard === undefined ? [] : bricksOf(dagboard), app, releases);
}
