// The workspace's lock's history (@microquant/contracts/sources' lock-history.ts): the states its
// lock has had, each the git libraries' commits the browser workspace's dagboards pinned, as the
// lock's `commits` lists them. The browser keeps only the workspace's latest files, as do a cloud
// drive and the account, and a repo on a git server is read at its branch's head alone, so the
// workspace records the history itself, in its store, the same wherever it's kept:
//
//   workspace.lock-history   {"versions": [{"at", "libraries": [{"repo", "commit", "tag"?, "kept", "trusted"?, "local"?}]}]}
//
// A state is recorded as the lock leaves it and as it comes to it, where the workspace changes its
// dagboards, and as the history is read, which catches what a sync or a copy changed. Each state is
// kept once, at the last time the lock was in it, the newest first, and only the latest
// KEPT_VERSIONS. A state with no git library isn't recorded, since there's nothing to roll back to.
// The user's own commits on a library, its forks, are recorded too, marked `local`, so the state a
// fork leaves the workspace in, once it replaced its library, is a state of its own. A workspace's
// export and its folder leave the history out, as they do the pins.
//
// A rollback keeps the state's commits again, each pinned anew, so the workspace fetches it from its
// repo where its files were dropped, and trusted only where it was when it was recorded, and names
// the libraries to move back, which the library's update then checks and applies (library-updates.ts).
// It names, too, the forks the workspace's dagboards pin now that the state didn't have, which the
// update moves them back from. It never moves a dagboard onto a fork: forks the state had and the
// dagboards pin now stay, and so do the dagboards on them.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { LibraryRollback, LockedLibraryVersion, LockHistory, LockRollback, LockVersion } from '@microquant/contracts/sources';
import { hex, sha1 } from '../bytes.ts';
import { isObject } from '../json.ts';
import type { ObjectKey, ObjectStore } from '../store/object-store.ts';
import { DAGBOARD } from '../store/service.ts';
import { pinnedBricksOf } from './dagboard-bricks.ts';
import { readPinOf, readPins, savePin } from './pinned.ts';

/** The object the lock's history is kept in. */
export const LOCK_HISTORY: ObjectKey = { type: 'google.protobuf.Struct', id: 'workspace.lock-history' };

/** How many of the lock's states the history keeps. */
export const KEPT_VERSIONS = 50;

/**
 * A git library's commit in a recorded state: its pin's tag, when it was kept, when the user
 * trusted it, if they had, and whether it's one of their own, a fork.
 */
interface RecordedLibrary {
  repo: string;
  commit: string;
  tag?: string;
  kept: string;
  trusted?: string;
  local?: true;
}

/** A recorded state of the lock, and when it was last in it. */
interface RecordedVersion {
  at: string;
  libraries: RecordedLibrary[];
}

export class LockVersions {
  private readonly store: ObjectStore;
  private readonly now: () => Date;
  // One record at a time, so two changes at once don't drop each other's state
  private queue: Promise<unknown> = Promise.resolve();

  /** Over the browser workspace's store, on `now`'s clock. */
  constructor(store: ObjectStore, now: () => Date = () => new Date()) {
    this.store = store;
    this.now = now;
  }

  /**
   * Records the lock's state now, as the newest, where it isn't the newest already, and answers
   * the history. A state the history has already moves to the front, at the time now.
   */
  record(): Promise<RecordedVersion[]> {
    const run = this.queue.then(() => this.recordNow());
    this.queue = run.catch(() => {});
    return run;
  }

  /** The lock's states, recorded first where the state now is new, the newest first. */
  async history(): Promise<LockHistory> {
    const versions = await this.record();
    const now = keyOf(await this.state());
    const listed: LockVersion[] = [];
    for (const version of versions) {
      const key = keyOf(version.libraries);
      const forks = version.libraries.filter(({ local }) => local === true);
      listed.push({
        id: await idOf(key), at: version.at, ...(key === now && { current: true }),
        libraries: listedOf(version.libraries.filter(({ local }) => local !== true)),
        ...(forks.length > 0 && { forks: listedOf(forks) }),
      });
    }
    return { versions: listed };
  }

  /**
   * Prepares the rollback to the state `id` names: records the state now first, so the rollback can
   * be undone, keeps each of its commits that differs from what the workspace's dagboards pin now,
   * and names those libraries, each with the forks the dagboards pin now that the state didn't
   * have. A library that no dagboard uses now is left out, as is one the state had only forks of,
   * or didn't have. Of a library the state pinned at several commits, it's the one kept last.
   * Throws NOT_FOUND for a state the history doesn't have.
   */
  async rollBack(id: string): Promise<LockRollback> {
    const versions = await this.record();
    let version: RecordedVersion | undefined;
    for (const recorded of versions) {
      if ((await idOf(keyOf(recorded.libraries))) === id) {
        version = recorded;
        break;
      }
    }
    if (version === undefined) {
      throw new RpcError(Code.NOT_FOUND, `The lock's history has no version ${JSON.stringify(id)}`);
    }
    const now = await this.state();
    const had = new Set(version.libraries.map(({ repo, commit }) => `${repo}@${commit}`));
    const libraries: LibraryRollback[] = [];
    for (const [repo, recorded] of byRepo(version.libraries.filter(({ local }) => local !== true))) {
      const pinned = now.filter((library) => library.repo === repo && library.local !== true).map(({ commit }) => commit);
      const forks = now.filter((library) => library.repo === repo && library.local === true && !had.has(`${repo}@${library.commit}`)).map(({ commit }) => commit);
      const target = keptLast(recorded);
      if (forks.length === 0 && pinned.every((commit) => commit === target.commit)) {
        continue;
      }
      await this.keep(target);
      libraries.push({ repo, to: target.commit, ...(target.tag !== undefined && { tag: target.tag }), ...(forks.length > 0 && { forks }) });
    }
    return { version: id, libraries };
  }

  // Pins a recorded commit again, kept now, so it isn't dropped while its update runs and the
  // workspace's dagboards go back to it, and trusted where it was recorded trusted. A pin the
  // workspace keeps already keeps its trust, its tag and its own fields.
  private async keep({ repo, commit, tag, trusted }: RecordedLibrary): Promise<void> {
    const kept = this.now().toISOString();
    const pin = await readPinOf(this.store, repo, commit);
    if (pin === undefined) {
      await savePin(this.store, { repo, commit, ...(tag !== undefined && { tag }), kept, ...(trusted !== undefined && { trusted }) });
    } else {
      await savePin(this.store, { ...pin, kept, ...(pin.trusted === undefined && trusted !== undefined && { trusted }) });
    }
  }

  private async recordNow(): Promise<RecordedVersion[]> {
    const versions = await this.read();
    const libraries = await this.state();
    const key = keyOf(libraries);
    if (libraries.length === 0 || (versions.length > 0 && keyOf(versions[0]!.libraries) === key)) {
      return versions;
    }
    const recorded = [{ at: this.now().toISOString(), libraries }, ...versions.filter((version) => keyOf(version.libraries) !== key)].slice(0, KEPT_VERSIONS);
    await this.store.save({ type: LOCK_HISTORY.type, id: LOCK_HISTORY.id, object: { '@type': LOCK_HISTORY.type, versions: recorded.map(versionJson) } });
    return recorded;
  }

  // The lock's state now: each git library's commit the workspace's dagboards pin, the user's own
  // marked local, by repo, then commit, with its pin's tag, kept and trusted times
  private async state(): Promise<RecordedLibrary[]> {
    const used = new Set<string>();
    for (const { object } of await this.store.list(DAGBOARD)) {
      for (const { repo, commit } of pinnedBricksOf(object)) {
        used.add(`${repo}@${commit}`);
      }
    }
    const pins = new Map((await readPins(this.store)).map(({ pin }) => [`${pin.repo}@${pin.commit}`, pin]));
    const libraries: RecordedLibrary[] = [];
    for (const pinned of [...used].sort()) {
      const at = pinned.lastIndexOf('@');
      const repo = pinned.slice(0, at);
      const commit = pinned.slice(at + 1);
      const pin = pins.get(pinned);
      libraries.push({
        repo, commit, ...(pin?.tag !== undefined && { tag: pin.tag }), kept: pin?.kept ?? '', ...(pin?.trusted !== undefined && { trusted: pin.trusted }),
        ...(pin?.local === true && { local: true as const }),
      });
    }
    return libraries;
  }

  // The recorded states, leaving out any that isn't one
  private async read(): Promise<RecordedVersion[]> {
    let object: JsonObject | null;
    try {
      ({ object } = await this.store.get(LOCK_HISTORY.type, LOCK_HISTORY.id));
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        return [];
      }
      throw err;
    }
    const versions = object?.versions;
    return Array.isArray(versions) ? versions.flatMap((version) => readVersion(version)) : [];
  }
}

// A state as the history's object keeps it
function versionJson({ at, libraries }: RecordedVersion): JsonObject {
  return {
    at,
    libraries: libraries.map(({ repo, commit, tag, kept, trusted, local }) => ({
      repo, commit, ...(tag !== undefined && { tag }), kept, ...(trusted !== undefined && { trusted }), ...(local === true && { local }),
    })),
  };
}

// A state as its JSON holds it, or none where it isn't one
function readVersion(json: JsonValue): RecordedVersion[] {
  if (!isObject(json) || typeof json.at !== 'string' || !Array.isArray(json.libraries)) {
    return [];
  }
  const libraries: RecordedLibrary[] = [];
  for (const library of json.libraries) {
    if (!isObject(library)) {
      return [];
    }
    const { repo, commit, tag, kept, trusted, local } = library;
    if (typeof repo !== 'string' || typeof commit !== 'string' || typeof kept !== 'string'
      || (tag !== undefined && typeof tag !== 'string') || (trusted !== undefined && typeof trusted !== 'string') || (local !== undefined && local !== true)) {
      return [];
    }
    libraries.push({ repo, commit, ...(tag !== undefined && { tag }), kept, ...(trusted !== undefined && { trusted }), ...(local === true && { local }) });
  }
  return libraries.length === 0 ? [] : [{ at: json.at, libraries }];
}

// A state's commits as the history lists them
const listedOf = (libraries: readonly RecordedLibrary[]): LockedLibraryVersion[] =>
  libraries.map(({ repo, commit, tag }) => ({ repo, commit, ...(tag !== undefined && { tag }) }));

// What tells two states apart: their commits, by repo
const keyOf = (libraries: readonly RecordedLibrary[]): string => libraries.map(({ repo, commit }) => `${repo}@${commit}`).sort().join('\n');

// A state's id, from its commits, so it stays the same as the state moves in the history
const idOf = async (key: string): Promise<string> => hex(await sha1(new TextEncoder().encode(key))).slice(0, 16);

// A state's libraries by repo, each with its commits
function byRepo(libraries: readonly RecordedLibrary[]): Map<string, RecordedLibrary[]> {
  const repos = new Map<string, RecordedLibrary[]>();
  for (const library of libraries) {
    repos.set(library.repo, [...(repos.get(library.repo) ?? []), library]);
  }
  return repos;
}

// Of a library's commits in one state, the one kept last, and of two kept at once, the first by commit
const keptLast = (libraries: readonly RecordedLibrary[]): RecordedLibrary =>
  [...libraries].sort((a, b) => (a.kept === b.kept ? (a.commit < b.commit ? -1 : 1) : a.kept > b.kept ? -1 : 1))[0]!;
