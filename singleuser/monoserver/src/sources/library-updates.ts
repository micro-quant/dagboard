// A git library's update across the workspace (@microquant/contracts/sources' library-updates.ts).
// Each of the browser workspace's dagboards that uses the library at another of its commits is
// checked at the commit the user reviewed and trusted: first its bricks' API there, which a
// library's release may not break (releaseApiCheck), then its results, recomputed with its bricks
// moved there, beside its saved ones, or, with none saved, beside what it computes at the commits it
// uses now (compare.ts). Nothing changes until the user confirms; then only the dagboards that
// passed move, and the workspace's lock, which pins the commits its dagboards pin, follows them.
// The user's own commits on the library stay as they are, as do their bricks.
//
// A fork, the user's own commit on the library, replaces the library across the workspace the same
// way, as npm's `overrides` replaces a package: as the user makes it, or a later commit on it, every
// dagboard at one of the library's commits from its repo, or at one of the fork's earlier commits,
// is checked at the fork, and those that pass move to it. A dagboard at another fork stays as it is.
// A rollback names the forks it moves the dagboards back from.
//
// A dagboard brought into the workspace, from a source, is aligned by the same check: each git
// library it uses at another commit than the workspace runs, the commit its other dagboards pin,
// is checked at that commit, and the dagboard moves there where it passes. Where one fails,
// the user chooses between the dagboard's version and leaving it in its source (align()). A
// workspace dagboard that still pins several commits of one library is aligned as it's saved,
// at the commit the workspace runs, or, where no other dagboard uses the library, the one of its
// own kept last, and saved as it is where the check fails (alignOnSave()).
//
// The lock's history (lock-history.ts) records the lock's state before and after an update moves
// it, and a rollback to an earlier state names the libraries to move back, which this checks and
// applies as an update.

import { toJson, type JsonObject, type JsonValue } from '@bufbuild/protobuf';
import { base64Decode } from '@bufbuild/protobuf/wire';
import { gitReferenceText } from '@microquant/contracts/dgb';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DagResultsSchema, type DagResults } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import {
  gitReference, isCommit, type ApplyLibraryUpdateRequest, type CheckLibraryUpdateRequest, type LibraryDagboardCheck, type LibraryUpdateCheck,
  type LibraryUpdateResult, type LibraryVersionChoice,
} from '@microquant/contracts/sources';
import { releaseApiCheck } from '@microquant/model/dashboards/utils/brick-api';
import { stored } from '../bundles/workspace/context.ts';
import { compareResults } from '../environments/compare.ts';
import { messageOf } from '../errors.ts';
import type { ObjectRecord } from '../store/driver.ts';
import type { ObjectStore } from '../store/object-store.ts';
import { isObject } from '../json.ts';
import { DAGBOARD, SNAPSHOT } from '../store/service.ts';
import { mapBricks, pinnedBricksOf } from './dagboard-bricks.ts';
import { GitStore } from './git-store.ts';
import { LockVersions } from './lock-history.ts';
import { latestTrustedCommit, localCommits, readPinOf, readTrustedPin } from './pinned.ts';

export interface LibraryUpdatesOptions {
  /** The browser workspace's store, whose dagboards the update moves. */
  store: ObjectStore;
  /** A brick's metadata, by its id, or undefined where there's no such brick. */
  metadata(functionId: string): Promise<FunctionMetadataJson | undefined>;
  /** Computes a DAG, in the gateway's JSON, with its output fixtures, as the workspace computes a dagboard. */
  compute(dag: JsonValue, outputFixtures: JsonValue, signal: AbortSignal): Promise<DagResults>;
  /** Drops the git libraries' commits that no dagboard pins any more, once the update moved them. */
  prune(): Promise<void>;
  /** The clock the lock's history records its states on. Default: the system's. */
  now?: () => Date;
}

// What the check and the update read of the library: its namespace, the commit it moves to, and the user's own commits
interface Target {
  repo: string;
  to: string;
  local: ReadonlySet<string>;
}

// A dagboard's check at a commit, but for the dagboard it names
type CheckOutcome = Omit<LibraryDagboardCheck, 'id' | 'from'>;

/** A dagboard aligned on the workspace's versions of its git libraries. */
export interface Alignment {
  /** The dagboard, in the gateway's JSON, with the bricks of each library that passed its check at the workspace's commit. */
  object: JsonObject;
  /** The libraries whose check failed, which it still uses as it did. */
  choices: LibraryVersionChoice[];
}

export class LibraryUpdates {
  private readonly options: LibraryUpdatesOptions;
  /** The lock's history, which records the states the workspace's dagboards pin. */
  readonly lock: LockVersions;

  constructor(options: LibraryUpdatesOptions) {
    this.options = options;
    this.lock = new LockVersions(options.store, options.now);
  }

  /**
   * Checks each dagboard that uses `repo` at another of its commits than `to`, in id order, but
   * those `except` names. No dagboard changes. Throws as target() does.
   */
  async check(request: CheckLibraryUpdateRequest, signal: AbortSignal): Promise<LibraryUpdateCheck> {
    const target = await this.target(request);
    const except = new Set(request.except);
    const dagboards: LibraryDagboardCheck[] = [];
    for (const record of byId(await this.options.store.list(DAGBOARD))) {
      signal.throwIfAborted();
      if (except.has(record.id)) {
        continue;
      }
      const from = fromCommits(record.object, target);
      if (from.length > 0) {
        dagboards.push(await this.checkDagboard(record, from, target, signal));
      }
    }
    return { repo: target.repo, to: target.to, dagboards };
  }

  /**
   * Moves the dagboards named, each that still uses `repo` at another of its commits, to `to`, all
   * at once, keeping their saved results, which the check found the same. A dagboard the workspace
   * no longer holds is left out. Throws as target() does.
   */
  async apply(request: ApplyLibraryUpdateRequest): Promise<LibraryUpdateResult> {
    const target = await this.target(request);
    const held = new Map((await this.options.store.list(DAGBOARD)).map((record) => [record.id, record]));
    const updated: string[] = [];
    const save = [...new Set(request.dagboards)].flatMap((id) => {
      const record = held.get(id);
      if (record === undefined || fromCommits(record.object, target).length === 0) {
        return [];
      }
      updated.push(id);
      const { schemaVersion, hash, searchMetadata } = record.metadata;
      return [{ type: DAGBOARD, id, object: moved(record.object!, target), schemaVersion, parentHash: base64Decode(hash), searchMetadata }];
    });
    if (save.length > 0) {
      // The lock's state it leaves, which a rollback goes back to
      await this.recordLock();
      await this.options.store.write({ save });
      await this.recordLock();
      await this.options.prune();
    }
    return { repo: target.repo, to: target.to, updated };
  }

  /** Records the lock's state in its history, which never fails the change that calls it. */
  async recordLock(): Promise<void> {
    await this.lock.record().catch(() => {});
  }

  // The library's namespace, the commit, which the workspace keeps and the user trusted, and their
  // own commits that stay as they are: all but `forks` and, for a fork, its own earlier commits.
  // Throws INVALID_ARGUMENT for a commit that isn't a full sha, and FAILED_PRECONDITION for one the
  // workspace doesn't keep, or one the user hasn't trusted, with UNTRUSTED_SOURCE
  private async target({ repo, to, forks = [] }: { repo: string; to: string; forks?: string[] }): Promise<Target> {
    for (const commit of [to, ...forks]) {
      if (!isCommit(commit)) {
        throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(commit)} isn't a commit's full sha`);
      }
    }
    const namespace = repo.toLowerCase();
    const pin = await readTrustedPin(this.options.store, namespace, to);
    if (pin === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `Review ${namespace} at ${to} and trust it first: the workspace doesn't keep it`);
    }
    const local = new Set(await localCommits(this.options.store, namespace));
    for (const commit of [...(pin.local === true ? await this.earlierCommits(to) : []), ...forks]) {
      local.delete(commit);
    }
    return { repo: namespace, to, local };
  }

  // The user's own commits that `fork`, one of theirs, follows, back to the library's commit it
  // starts on, the newest first: none where the workspace doesn't keep its commit
  private async earlierCommits(fork: string): Promise<string[]> {
    const git = new GitStore(this.options.store, this.options.now ?? (() => new Date()));
    const earlier: string[] = [];
    for (let at = (await git.commit(fork))?.local?.parent; at !== undefined && !earlier.includes(at);) {
      const kept = await git.commit(at);
      if (kept?.local === undefined) {
        break;
      }
      earlier.push(at);
      at = kept.local.parent;
    }
    return earlier;
  }

  /**
   * A dagboard brought into the workspace, in the gateway's JSON, aligned on the commit of each git
   * library it uses that the workspace runs: the commit the workspace's other dagboards pin, but
   * for `except`'s, the one kept last where they pin several. Each library it uses at another of
   * its commits, but for the user's own, is checked there as an update checks a dagboard, beside
   * `saved`, its results, or, with none, beside what it computes as it is, and moves there where it
   * passes. A library no other dagboard uses stays as it is. With `several`, only the libraries it
   * pins at several commits are aligned, and one no other dagboard uses is checked at the one of
   * those kept last. Nothing is written.
   */
  async align(
    object: JsonObject, { saved, except, several = false }: { saved?: JsonObject | null; except?: string; several?: boolean }, signal: AbortSignal,
  ): Promise<Alignment> {
    let built: Promise<DagResults> | undefined;
    const results = saved === undefined || saved === null ? undefined : stored(DagResultsSchema, SNAPSHOT, saved);
    // Its results as it is, computed once, where it carries none
    const before = (): Promise<DagResults> =>
      (built ??= results !== undefined && results.results.length > 0 ? Promise.resolve(results) : this.computed(object, signal));
    let aligned = object;
    const choices: LibraryVersionChoice[] = [];
    for (const [repo, commits] of libraryCommits(object)) {
      signal.throwIfAborted();
      const local = new Set(await localCommits(this.options.store, repo));
      const own = commits.filter((commit) => !local.has(commit));
      if (several && own.length < 2) {
        continue;
      }
      const workspace = (await this.runningCommit(repo, except))?.commit;
      const to = workspace ?? (several ? (await latestTrustedCommit(this.options.store, repo, own))?.commit : undefined);
      if (to === undefined || own.every((commit) => commit === to)) {
        continue;
      }
      const target = { repo, to, local };
      const checked = await this.checkAt(aligned, target, before, signal);
      if (checked.outcome === 'passes') {
        aligned = moved(aligned, target);
      } else {
        choices.push(await this.choiceOf(target, own, checked));
      }
    }
    return { object: aligned, choices };
  }

  /**
   * A workspace dagboard as it's saved, `object` in the gateway's JSON, with each git library it
   * uses at several commits aligned on one (align()), where the check passes, and the rest as it is.
   * One that uses no library at several commits is saved as it is, unchecked.
   */
  async alignOnSave(id: string, object: JsonValue | undefined, signal = new AbortController().signal): Promise<JsonValue | undefined> {
    if (!isObject(object) || ![...libraryCommits(object).values()].some((commits) => commits.length > 1)) {
      return object;
    }
    // What's stored of it, and its results, are of the dagboard before the user's changes, so the check leaves them out
    return (await this.align(object, { except: id, several: true }, signal)).object;
  }

  // The commit of a repo's that the workspace's dagboards but `except` pin, the one kept last that
  // the user trusted, never one of their own, or undefined when they pin none
  private async runningCommit(repo: string, except: string | undefined): Promise<{ commit: string } | undefined> {
    const pinned: string[] = [];
    for (const record of await this.options.store.list(DAGBOARD)) {
      if (record.id !== except) {
        pinned.push(...(libraryCommits(record.object).get(repo) ?? []));
      }
    }
    return latestTrustedCommit(this.options.store, repo, pinned);
  }

  // The user's choice of a library whose check failed: the workspace's commit, and the dagboard's
  // own it'd move to, the one kept last that the user trusted, or else its first
  private async choiceOf({ repo, to }: Target, own: string[], { outcome, bricks, message }: CheckOutcome): Promise<LibraryVersionChoice> {
    const others = own.filter((commit) => commit !== to);
    const dagboard = (await latestTrustedCommit(this.options.store, repo, others))?.commit ?? others[0]!;
    const [workspaceTag, dagboardTag] = await Promise.all([to, dagboard].map(async (commit) => (await readPinOf(this.options.store, repo, commit))?.tag));
    return {
      repo, workspace: to, ...(workspaceTag !== undefined && { workspaceTag }), dagboard, ...(dagboardTag !== undefined && { dagboardTag }),
      outcome: outcome as LibraryVersionChoice['outcome'], ...(bricks !== undefined && { bricks }), ...(message !== undefined && { message }),
    };
  }

  private async checkDagboard({ id, object }: ObjectRecord, from: string[], target: Target, signal: AbortSignal): Promise<LibraryDagboardCheck> {
    const before = async (): Promise<DagResults> => (await this.saved(id)) ?? this.computed(object!, signal);
    return { id, from, ...(await this.checkAt(object, target, before, signal)) };
  }

  // A stored dagboard checked at the target's commit: its bricks' API, then its results there
  // beside `before`, its saved results or what it computes as it is
  private async checkAt(object: JsonObject | null, target: Target, before: () => Promise<DagResults>, signal: AbortSignal): Promise<CheckOutcome> {
    try {
      const broken = await this.brokenBricks(object, target);
      if (broken.length > 0) {
        return { outcome: 'api', bricks: broken };
      }
      const dagboard = stored(DagboardSchema, DAGBOARD, object);
      if (dagboard?.dag === undefined) {
        return { outcome: 'failed', message: 'It has no DAG to compute.' };
      }
      let now: DagResults;
      try {
        now = await this.computed(moved(object!, target), signal);
      } catch (err) {
        signal.throwIfAborted();
        return { outcome: 'failed', message: messageOf(err) };
      }
      let then: DagResults;
      try {
        then = await before();
      } catch (err) {
        signal.throwIfAborted();
        return { outcome: 'failed', message: `It fails to compute at the version it uses now: ${messageOf(err)}` };
      }
      const { same, bricks } = compareResults(then, now, dagboard.dag);
      return same ? { outcome: 'passes' } : { outcome: 'differs', bricks };
    } catch (err) {
      signal.throwIfAborted();
      return { outcome: 'failed', message: messageOf(err) };
    }
  }

  // The bricks of the library the dagboard uses that `to` removed, or whose API it broke, by module path, each once
  private async brokenBricks(object: JsonObject | null, { repo, to, local }: Target): Promise<string[]> {
    const broken: string[] = [];
    for (const pinned of pinnedBricksOf(object)) {
      if (pinned.repo !== repo || pinned.commit === to || local.has(pinned.commit)) {
        continue;
      }
      for (const path of pinned.bricks) {
        if (broken.includes(path)) {
          continue;
        }
        const [before, after] = await Promise.all([
          this.options.metadata(gitReferenceText({ repo, commit: pinned.commit, path })), this.options.metadata(gitReferenceText({ repo, commit: to, path })),
        ]);
        if (after === undefined || (before !== undefined && releaseApiCheck(before, after).apiChanged)) {
          broken.push(path);
        }
      }
    }
    return broken;
  }

  // A stored dagboard computed, with its default values as its output fixtures
  private async computed(object: JsonObject, signal: AbortSignal): Promise<DagResults> {
    const dagboard = stored(DagboardSchema, DAGBOARD, object);
    const { dag = {}, defaultValues = {} } = (dagboard === undefined ? {} : toJson(DagboardSchema, dagboard)) as { dag?: JsonValue; defaultValues?: JsonValue };
    return this.options.compute(dag, defaultValues, signal);
  }

  // A dagboard's saved results, or undefined where it has none
  private async saved(id: string): Promise<DagResults | undefined> {
    try {
      const results = stored(DagResultsSchema, SNAPSHOT, (await this.options.store.get(SNAPSHOT, id)).object);
      return results !== undefined && results.results.length > 0 ? results : undefined;
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        return undefined;
      }
      throw err;
    }
  }
}

// The git libraries' commits a stored dagboard pins, by repo, in the order its nodes name them
function libraryCommits(object: JsonObject | null): Map<string, string[]> {
  const commits = new Map<string, string[]>();
  for (const { repo, commit } of pinnedBricksOf(object)) {
    commits.set(repo, [...(commits.get(repo) ?? []), commit]);
  }
  return commits;
}

// The library's commits a stored dagboard uses that the update moves from: but for `to` and the user's own, each once
function fromCommits(object: JsonObject | null, { repo, to, local }: Target): string[] {
  return [...new Set(pinnedBricksOf(object).filter((pinned) => pinned.repo === repo && pinned.commit !== to && !local.has(pinned.commit)).map(({ commit }) => commit))];
}

// A stored dagboard with its bricks of the library, at the commits the update moves from, at `to`
function moved(object: JsonObject, { repo, to, local }: Target): JsonObject {
  return mapBricks(object, (id) => {
    const git = gitReference(id);
    return git === undefined || git.repo.toLowerCase() !== repo || git.commit === to || local.has(git.commit) ? id : gitReferenceText({ repo, commit: to, path: git.path });
  });
}

const byId = (records: ObjectRecord[]): ObjectRecord[] => [...records].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
