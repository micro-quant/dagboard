// A git library's update across the workspace (@microquant/contracts/sources' library-updates.ts).
// Each of the browser workspace's dagboards that uses the library at another of its commits is
// checked at the commit the user reviewed and trusted: first its bricks' API there, which a
// library's release may not break (releaseApiCheck), then its results, recomputed with its bricks
// moved there, beside its saved ones, or, with none saved, beside what it computes at the commits it
// uses now (compare.ts). Nothing changes until the user confirms; then only the dagboards that
// passed move, and the workspace's lock, which pins the commits its dagboards pin, follows them.
// The user's own commits on the library stay as they are, as do their bricks.

import { toJson, type JsonObject, type JsonValue } from '@bufbuild/protobuf';
import { base64Decode } from '@bufbuild/protobuf/wire';
import { gitReferenceText } from '@microquant/contracts/dgb';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DagResultsSchema, type DagResults } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import {
  gitReference, isCommit, type ApplyLibraryUpdateRequest, type CheckLibraryUpdateRequest, type LibraryDagboardCheck, type LibraryUpdateCheck,
  type LibraryUpdateResult,
} from '@microquant/contracts/sources';
import { releaseApiCheck } from '@microquant/model/dashboards/utils/brick-api';
import { stored } from '../bundles/workspace/context.ts';
import { compareResults } from '../environments/compare.ts';
import { messageOf } from '../errors.ts';
import type { ObjectRecord } from '../store/driver.ts';
import type { ObjectStore } from '../store/object-store.ts';
import { DAGBOARD, SNAPSHOT } from '../store/service.ts';
import { mapBricks, pinnedBricksOf } from './dagboard-bricks.ts';
import { localCommits, readTrustedPin } from './pinned.ts';

export interface LibraryUpdatesOptions {
  /** The browser workspace's store, whose dagboards the update moves. */
  store: ObjectStore;
  /** A brick's metadata, by its id, or undefined where there's no such brick. */
  metadata(functionId: string): Promise<FunctionMetadataJson | undefined>;
  /** Computes a DAG, in the gateway's JSON, with its output fixtures, as the workspace computes a dagboard. */
  compute(dag: JsonValue, outputFixtures: JsonValue, signal: AbortSignal): Promise<DagResults>;
  /** Drops the git libraries' commits that no dagboard pins any more, once the update moved them. */
  prune(): Promise<void>;
}

// What the check and the update read of the library: its namespace, the commit it moves to, and the user's own commits
interface Target {
  repo: string;
  to: string;
  local: ReadonlySet<string>;
}

export class LibraryUpdates {
  private readonly options: LibraryUpdatesOptions;

  constructor(options: LibraryUpdatesOptions) {
    this.options = options;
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
      await this.options.store.write({ save });
      await this.options.prune();
    }
    return { repo: target.repo, to: target.to, updated };
  }

  // The library's namespace, the commit, which the workspace keeps and the user trusted, and their
  // own commits. Throws INVALID_ARGUMENT for a commit that isn't a full sha, and FAILED_PRECONDITION
  // for one the workspace doesn't keep, one the user hasn't trusted, with UNTRUSTED_SOURCE, or one of their own
  private async target({ repo, to }: { repo: string; to: string }): Promise<Target> {
    if (!isCommit(to)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(to)} isn't a commit's full sha`);
    }
    const namespace = repo.toLowerCase();
    const pin = await readTrustedPin(this.options.store, namespace, to);
    if (pin === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `Review ${namespace} at ${to} and trust it first: the workspace doesn't keep it`);
    }
    if (pin.local === true) {
      throw new RpcError(Code.FAILED_PRECONDITION, `${namespace} at ${to} is a change of your own, which the workspace's dagboards don't move to together`);
    }
    return { repo: namespace, to, local: new Set(await localCommits(this.options.store, namespace)) };
  }

  private async checkDagboard({ id, object }: ObjectRecord, from: string[], target: Target, signal: AbortSignal): Promise<LibraryDagboardCheck> {
    const checked = { id, from };
    try {
      const broken = await this.brokenBricks(object, target);
      if (broken.length > 0) {
        return { ...checked, outcome: 'api', bricks: broken };
      }
      const dagboard = stored(DagboardSchema, DAGBOARD, object);
      if (dagboard?.dag === undefined) {
        return { ...checked, outcome: 'failed', message: 'It has no DAG to compute.' };
      }
      let now: DagResults;
      try {
        now = await this.computed(moved(object!, target), signal);
      } catch (err) {
        signal.throwIfAborted();
        return { ...checked, outcome: 'failed', message: messageOf(err) };
      }
      let before = await this.saved(id);
      if (before === undefined) {
        try {
          before = await this.computed(object!, signal);
        } catch (err) {
          signal.throwIfAborted();
          return { ...checked, outcome: 'failed', message: `It fails to compute at the version it uses now: ${messageOf(err)}` };
        }
      }
      const { same, bricks } = compareResults(before, now, dagboard.dag);
      return same ? { ...checked, outcome: 'passes' } : { ...checked, outcome: 'differs', bricks };
    } catch (err) {
      signal.throwIfAborted();
      return { ...checked, outcome: 'failed', message: messageOf(err) };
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
