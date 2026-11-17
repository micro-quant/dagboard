// The git libraries' commits that dagboards pin: a dagboard of any source may use a
// git library's brick by its reference pinned to a commit, `<repo>@<commit>/<module.path>`
// (@microquant/contracts/dgb's gitReference). The workspace's git objects keep the commit
// (git-objects.ts), so the dagboard runs the same code after the source moves to a newer commit,
// or is removed, or the repo or its history goes away, and the browser workspace's store keeps a
// pin of it, a google.protobuf.Struct, which the git objects keep the commit for:
//
//   pinned/<repo>@<commit>   {"repo", "commit", "tag"?, "local"?: true, "kept", "trusted"?}
//
// `repo` is the repo's namespace, `<host>/<path>` in lower case (publishedNamespace), `tag` the
// version tag the source was added at, which the lock records, `local` for a commit
// only a workspace has, the user's change to the library, `kept` when the workspace kept it,
// and `trusted` when the user trusted its code, which runs only then, in hosts of its own.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { readPinnedCommits, RepoLayoutError, type PinnedCommit } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isObject } from '../json.ts';
import type { ObjectKey, ObjectStore, SaveRequest } from '../store/object-store.ts';
import { untrustedCommit } from './refusals.ts';

/** The type of the objects the pins are kept in. */
const PINNED_TYPE = 'google.protobuf.Struct';

const PREFIX = 'pinned/';

/** The object a pinned commit's pin is kept in, by its repo's namespace and its commit. */
export const pinnedKey = (repo: string, commit: string): ObjectKey => ({ type: PINNED_TYPE, id: `${PREFIX}${repo}@${commit}` });

/** A pinned commit as the workspace keeps it. */
export interface Pin extends PinnedCommit {
  /** When the workspace kept it, in RFC 3339. */
  kept: string;
  /** When the user trusted its code, in RFC 3339. Default: never, so its bricks don't run. */
  trusted?: string;
}

/** The object a pin is kept in, a google.protobuf.Struct in the gateway's JSON. */
export function pinObject({ repo, commit, tag, local, kept, trusted }: Pin): JsonObject {
  return {
    '@type': PINNED_TYPE, repo, commit, ...(tag !== undefined && { tag }), ...(local === true && { local }), kept, ...(trusted !== undefined && { trusted }),
  };
}

/** A pin as its object holds it. Throws INVALID_ARGUMENT, naming `where`, for an object that doesn't hold one. */
function readPin(object: JsonValue | null, where: string): Pin {
  const { repo, commit, tag, local, kept, trusted } = isObject(object) ? object : {};
  if (typeof kept !== 'string' || (trusted !== undefined && typeof trusted !== 'string')) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${where} must hold {"repo", "commit", "tag"?, "local"?, "kept", "trusted"?}`);
  }
  let pin: PinnedCommit;
  try {
    [pin] = readPinnedCommits([{ repo, commit, ...(tag !== undefined && { tag }), ...(local !== undefined && { local }) }]) as [PinnedCommit];
  } catch (err) {
    throw err instanceof RepoLayoutError ? new RpcError(Code.INVALID_ARGUMENT, `${where}: ${err.message}`) : err;
  }
  return { ...pin, kept, ...(trusted !== undefined && { trusted }) };
}

/** The pin the store keeps for a repo's namespace and a commit, or undefined when it keeps none. */
export async function readPinOf(store: ObjectStore, repo: string, commit: string): Promise<Pin | undefined> {
  const key = pinnedKey(repo, commit);
  let object: JsonObject | null;
  try {
    ({ object } = await store.get(key.type, key.id));
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
      return undefined;
    }
    throw err;
  }
  return readPin(object, key.id);
}

/** The pins the store keeps, with their keys, leaving out an object that isn't one. */
export async function readPins(store: ObjectStore): Promise<{ key: ObjectKey; pin: Pin }[]> {
  return (await store.list(PINNED_TYPE, `^${PREFIX}`)).flatMap(({ id, object }) => {
    try {
      return [{ key: { type: PINNED_TYPE, id }, pin: readPin(object, id) }];
    } catch {
      return [];
    }
  });
}

/**
 * The version tag a git source's ref is, which a pin keeps: `vX.Y.Z`, or `<library>/vX.Y.Z` in a
 * repo of several libraries. Undefined for any other ref, such as a branch, since
 * only a tag names a version.
 */
export function versionTag(ref: string): string | undefined {
  return /^(?:[A-Za-z0-9_.-]+\/)?v\d+\.\d+\.\d+$/u.test(ref) ? ref : undefined;
}

/** Keeps a pin in the store, under its repo's namespace and its commit, or under `key`, where it was read. */
export async function savePin(store: ObjectStore, pin: Pin, key: ObjectKey = pinnedKey(pin.repo, pin.commit)): Promise<void> {
  await store.save(pinSave(pin, key));
}

/** The save that keeps a pin, as savePin() keeps it, for a batch that writes it with other objects in the same commit. */
export function pinSave(pin: Pin, key: ObjectKey = pinnedKey(pin.repo, pin.commit)): SaveRequest {
  return { type: key.type, id: key.id, object: pinObject(pin) };
}

/** The commits of a repo's namespace that only the workspace has, the user's own, as the store's pins say. */
export async function localCommits(store: ObjectStore, repo: string): Promise<string[]> {
  return (await readPins(store)).flatMap(({ pin }) => (pin.local === true && pin.repo === repo ? [pin.commit] : []));
}

/**
 * The pin of a git library's commit the store keeps, or undefined when it keeps none. Throws
 * FAILED_PRECONDITION, with UNTRUSTED_SOURCE, for one whose code the user hasn't trusted.
 */
export async function readTrustedPin(store: ObjectStore, repo: string, commit: string): Promise<Pin | undefined> {
  const pin = await readPinOf(store, repo, commit);
  if (pin !== undefined && pin.trusted === undefined) {
    throw untrustedCommit(repo, commit);
  }
  return pin;
}

/**
 * Of a repo's commits, the one kept last that the user trusted, never one of their own on the
 * library, or undefined when none is. Two kept at once go by their commit, so the choice is stable.
 */
export async function latestTrustedCommit(store: ObjectStore, repo: string, commits: Iterable<string>): Promise<Pin | undefined> {
  const pins = await Promise.all([...new Set(commits)].map((commit) => readPinOf(store, repo, commit)));
  const usable = pins.filter((pin): pin is Pin => pin !== undefined && pin.local !== true && pin.trusted !== undefined);
  usable.sort((a, b) => (a.kept === b.kept ? (a.commit < b.commit ? -1 : 1) : a.kept > b.kept ? -1 : 1));
  return usable[0];
}
