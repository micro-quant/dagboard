// The workspace's release of the managed Python environment: its lock pins one, such as
// `py-2026.10`, and the workspace's bricks run on it, for as long as it likes. The store keeps the
// pin in an object of its own, ENVIRONMENT, which the lock written to a folder or an export carries
// (bundles/workspace/export.ts). A new workspace takes the app's release once it saves a dagboard,
// as does one saved before releases had names, so that a backup restored into a workspace with
// none yet brings its own.
//
// "Environment update available" (Settings → Sources): when the app ships a newer release than the
// pinned one, a check recomputes every dagboard of the workspace on it, in a draft of the workspace
// with runtime hosts of its own, and compares each with its saved results (compare.ts). The lock
// moves only once the user confirms, and the runtime hosts then run the new release. A library the
// workspace uses that requires a newer release, in its pyproject.toml, or its pyenv.json or
// renv.json in workspace format 4, and a dagboard brought in whose lock pins one, are named as
// what needs the update.
//
// A folder's lock, or a backup's, that pins a newer release than the store's moves the store's pin
// there, as an update another device took. A new workspace, which pins none yet, takes the release
// of the folder it's first kept in, an earlier one than the app's too, and the lock that first
// sync writes back keeps it. A release the app doesn't have, where the host no longer keeps its
// assets, runs on the app's own, and says so.

import { toJson, type JsonObject } from '@bufbuild/protobuf';
import { compareEnvironmentReleases, isEnvironmentRelease } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DAGSchema, DagResultsSchema, type DagResults } from '@microquant/contracts/shared/dag';
import type { PackageFile } from '@microquant/contracts/runtime-worker';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import type { DagboardCheck, EnvironmentCheck, EnvironmentNeed, EnvironmentStatus } from '@microquant/contracts/sources';
import { stored } from '../bundles/workspace/context.ts';
import { messageOf } from '../errors.ts';
import type { RuntimeHosts } from '../hosts/index.ts';
import { fromGatewayJson } from '../protojson.ts';
import type { ObjectKey, ObjectStore } from '../store/object-store.ts';
import { DAGBOARD, SNAPSHOT } from '../store/service.ts';
import { compareResults } from './compare.ts';

/** Where the store keeps the pin: a google.protobuf.Struct, since no proto describes it. */
export const ENVIRONMENT: ObjectKey = { type: 'google.protobuf.Struct', id: 'workspace.environment' };

/** The releases the app has, and the runtime hosts that run them. */
export interface EnvironmentReleases {
  /** The app's own release, as its assets name it, or undefined for assets with no name. */
  current(): Promise<string | undefined>;
  /** The URL of a release's assets, ending in `/`, where the app has it: its own, and each one the host keeps. */
  assets(release: string): Promise<string | undefined>;
  /** Has the workspace's runtime hosts run the release whose assets are at `assets`. */
  use(assets: string): void;
  /** Runtime hosts of their own for the release whose assets are at `assets`, for a check, and how to close them. */
  hosts(assets: string): ReleaseHosts;
}

/** A check's runtime hosts, which run the release it checks. */
interface ReleaseHosts {
  /** The hosts of the draft's own bricks and the libraries'. */
  hosts: RuntimeHosts;
  /**
   * The hosts of each source the draft opens, a git source or a commit a dagboard pins, which put
   * `packages` in their workers, as the workspace's sandbox hosts do, on the same release.
   */
  sandboxHosts(packages?: readonly PackageFile[]): { hosts: RuntimeHosts; close(): void };
  /** Closes the hosts, and those `sandboxHosts` gave. */
  close(): void;
}

/** A draft of the workspace, whose bricks run on the hosts it was made with. */
interface EnvironmentDraft {
  router: { unary(method: string, body: unknown, context: { metadata: Record<string, string>; signal: AbortSignal }): Promise<unknown> };
  close(): void;
}

/**
 * A library of a source the workspace uses that requires a release, in its pyproject.toml's
 * [tool.bricks] requires-environment, or the newer of its pyenv.json's and renv.json's release in
 * workspace format 4.
 */
interface RequiringLibrary {
  name: string;
  source: string;
  release: string;
}

interface WorkspaceEnvironmentOptions {
  store: ObjectStore;
  releases: EnvironmentReleases;
  /** A draft of the workspace's store whose bricks, and its sources', run on `hosts`. */
  draft(hosts: ReleaseHosts): EnvironmentDraft;
  /** The libraries of the sources the workspace uses that require a release. Default: none. */
  libraries?(): Promise<RequiringLibrary[]>;
}

// The stored pin, and what the dagboards brought in need, by id
interface Pin {
  release?: string;
  dagboards: Map<string, string>;
}

export class WorkspaceEnvironment {
  private readonly store: ObjectStore;
  private readonly releases: EnvironmentReleases;
  private readonly draft: (hosts: ReleaseHosts) => EnvironmentDraft;
  private readonly libraries: () => Promise<RequiringLibrary[]>;
  private pin?: Promise<Pin>;
  // The newest release keep() was given and hasn't pinned yet. A folder's sync gives it and writes
  // the folder's lock before the pin is saved, which waits for the sync, so the lock it writes pins
  // it, and not the app's release, for a workspace that pins none yet
  private kept?: string;
  // The one change at a time: a first save's pin, an update, or a pin a folder brings
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unwatch: () => void;
  private readonly unsaved: () => void;

  constructor({ store, releases, draft, libraries = async () => [] }: WorkspaceEnvironmentOptions) {
    this.store = store;
    this.releases = releases;
    this.draft = draft;
    this.libraries = libraries;
    // Another tab's change is read again, and its hosts follow it
    this.unwatch = store.onChange(({ type, id }) => {
      if (type === ENVIRONMENT.type && id === ENVIRONMENT.id) {
        this.pin = undefined;
        void this.start();
      }
    });
    this.unsaved = store.onCommit(() => {
      void this.pinFirst();
      void this.forgetDeleted();
    });
  }

  /** Has the runtime hosts run the workspace's release, once the store says which. Never rejects: they run the app's own where it can't. */
  async start(): Promise<void> {
    try {
      const running = await this.running();
      const assets = running === undefined ? undefined : await this.releases.assets(running);
      if (assets !== undefined) {
        this.releases.use(assets);
      }
    } catch (err) {
      console.warn(`The workspace runs the app's own Python environment: ${messageOf(err)}`);
    }
  }

  /**
   * The release the workspace's lock pins, or the app's for one not saved since releases had names:
   * the lock's `environment`. A release keep() takes, and hasn't saved yet, counts as pinned.
   */
  async locked(): Promise<string | undefined> {
    const { release } = await this.read();
    const kept = this.kept;
    if (kept !== undefined && (release === undefined || compareEnvironmentReleases(kept, release) > 0)) {
      return kept;
    }
    return release ?? (await this.releases.current());
  }

  /** The pin, what runs, the app's release, the update it offers, and what needs one. */
  async status(): Promise<EnvironmentStatus> {
    const [{ release: pinned, dagboards }, current, running] = await Promise.all([this.read(), this.releases.current(), this.running()]);
    // Only the dagboards the workspace still holds, which a folder's sync may have deleted meanwhile
    const held = dagboards.size === 0 ? new Set<string>() : new Set((await this.store.list(DAGBOARD)).map(({ id }) => id));
    const base = pinned ?? current;
    const newer = (release: string): boolean => base === undefined || compareEnvironmentReleases(release, base) > 0;
    const needs: EnvironmentNeed[] = [
      ...(await this.libraries()).filter(({ release }) => newer(release))
        .map(({ name, source, release }): EnvironmentNeed => ({ kind: 'library', name, source, release })),
      ...[...dagboards].filter(([id, release]) => held.has(id) && newer(release)).map(([name, release]): EnvironmentNeed => ({ kind: 'dagboard', name, release })),
    ].sort((a, b) => compareEnvironmentReleases(a.release, b.release) || a.name.localeCompare(b.name));
    const update = current !== undefined && pinned !== undefined && compareEnvironmentReleases(current, pinned) > 0 ? current : undefined;
    return {
      ...(pinned !== undefined && { pinned }), ...(running !== undefined && { running }), ...(current !== undefined && { current }),
      ...(update !== undefined && { update }), needs,
    };
  }

  /**
   * Recomputes each of the workspace's dagboards on `release`, in a draft with runtime hosts of its
   * own, its sources' too, and compares it with its saved results. The lock stays. Throws INVALID_ARGUMENT for a name
   * that isn't a release's, and FAILED_PRECONDITION for a release the app doesn't have.
   */
  async check(release: string, signal: AbortSignal): Promise<EnvironmentCheck> {
    const assets = await this.assetsOf(release);
    const from = await this.running();
    const hosts = this.releases.hosts(assets);
    const draft = this.draft(hosts);
    try {
      const dagboards: DagboardCheck[] = [];
      for (const { id, object } of (await this.store.list(DAGBOARD)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
        signal.throwIfAborted();
        dagboards.push(await this.checkDagboard(id, object, draft, signal));
      }
      return { release, ...(from !== undefined && { from }), dagboards };
    } finally {
      draft.close();
      hosts.close();
    }
  }

  /**
   * Pins `release` in the workspace's lock, which the user confirmed after its check, and has the
   * runtime hosts run it. Throws as check() does.
   */
  apply(release: string): Promise<EnvironmentStatus> {
    return this.serially(async () => {
      const assets = await this.assetsOf(release);
      const { dagboards } = await this.read();
      await this.write({ release, dagboards: new Map([...dagboards].filter(([, needed]) => compareEnvironmentReleases(needed, release) > 0)) });
      this.releases.use(assets);
      return this.status();
    });
  }

  /**
   * Takes `release` from a lock the workspace was kept or backed up with, such as a folder's, where
   * it's newer than the store's pin, or the store has none, as an update another device took, or
   * as a new workspace's first sync takes the release of the folder it's kept in, an earlier one
   * than the app's too. Leaves a name that isn't a release's.
   */
  keep(release: string | undefined): Promise<void> {
    if (release === undefined || !isEnvironmentRelease(release)) {
      return Promise.resolve();
    }
    if (this.kept === undefined || compareEnvironmentReleases(release, this.kept) > 0) {
      this.kept = release;
    }
    return this.serially(async () => {
      try {
        const pin = await this.read();
        if (pin.release === undefined || compareEnvironmentReleases(release, pin.release) > 0) {
          await this.write({ ...pin, release });
          await this.start();
        }
      } finally {
        if (this.kept === release) {
          this.kept = undefined;
        }
      }
    });
  }

  /**
   * Records that the dagboards brought in, by id, come from a lock that pins `release`, where it's
   * newer than the workspace's. Where it isn't, or the lock pins none, they replaced any dagboard
   * of theirs that needed a newer one, and need none.
   */
  brought(release: string | undefined, dagboards: readonly string[]): Promise<void> {
    if (dagboards.length === 0) {
      return Promise.resolve();
    }
    const pinned = release !== undefined && isEnvironmentRelease(release) ? release : undefined;
    return this.serially(async () => {
      const pin = await this.read();
      const base = pin.release ?? (await this.releases.current());
      if (pinned !== undefined && (base === undefined || compareEnvironmentReleases(pinned, base) > 0)) {
        await this.write({ ...pin, dagboards: new Map([...pin.dagboards, ...dagboards.map((id) => [id, pinned] as const)]) });
      } else if (dagboards.some((id) => pin.dagboards.has(id))) {
        await this.write({ ...pin, dagboards: new Map([...pin.dagboards].filter(([id]) => !dagboards.includes(id))) });
      }
    });
  }

  close(): void {
    this.unwatch();
    this.unsaved();
  }

  // The release the bricks run on: the pinned one where the app has it, and the app's otherwise
  private async running(): Promise<string | undefined> {
    const { release } = await this.read();
    return release !== undefined && (await this.releases.assets(release)) !== undefined ? release : this.releases.current();
  }

  // Pins the app's release once the workspace holds a dagboard, if it has none, and keep() has no
  // release to pin in its place
  private pinFirst(): Promise<void> {
    return this.serially(async () => {
      const pin = await this.read();
      if (pin.release !== undefined) {
        return;
      }
      const current = await this.releases.current();
      if (current !== undefined && (await this.store.list(DAGBOARD)).length > 0 && this.kept === undefined) {
        await this.write({ ...pin, release: current });
      }
    }).catch((err: unknown) => console.warn(`The workspace's lock pins no Python environment yet: ${messageOf(err)}`));
  }

  // Forgets what each dagboard brought in needs once it's deleted, so that a new dagboard of its
  // name needs nothing
  private forgetDeleted(): Promise<void> {
    return this.serially(async () => {
      const pin = await this.read();
      if (pin.dagboards.size === 0) {
        return;
      }
      const held = new Set((await this.store.list(DAGBOARD)).map(({ id }) => id));
      if ([...pin.dagboards.keys()].some((id) => !held.has(id))) {
        await this.write({ ...pin, dagboards: new Map([...pin.dagboards].filter(([id]) => held.has(id))) });
      }
    }).catch((err: unknown) => console.warn(`The workspace still says what a deleted dagboard needs of the Python environment: ${messageOf(err)}`));
  }

  private async assetsOf(release: string): Promise<string> {
    if (!isEnvironmentRelease(release)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(release)} isn't an environment release, such as "py-2026.10"`);
    }
    const assets = await this.releases.assets(release);
    if (assets === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `This app doesn't have Python environment ${release}`);
    }
    return assets;
  }

  private async checkDagboard(id: string, object: JsonObject | null, draft: EnvironmentDraft, signal: AbortSignal): Promise<DagboardCheck> {
    const dagboard = stored(DagboardSchema, DAGBOARD, object);
    let saved: DagResults | undefined;
    try {
      saved = stored(DagResultsSchema, SNAPSHOT, (await this.store.get(SNAPSHOT, id)).object);
    } catch (err) {
      if (!(err instanceof RpcError && err.code === Code.NOT_FOUND)) {
        throw err;
      }
    }
    if (dagboard?.dag === undefined) {
      return { id, outcome: 'failed', message: 'It has no DAG to compute.' };
    }
    let now: DagResults;
    try {
      const { defaultValues = {} } = toJson(DagboardSchema, dagboard) as { defaultValues?: JsonObject };
      const answer = await draft.router.unary('mq.dag.DagService/Compute', { dag: toJson(DAGSchema, dagboard.dag), outputFixtures: defaultValues }, { metadata: {}, signal });
      now = fromGatewayJson(DagResultsSchema, answer as JsonObject);
    } catch (err) {
      signal.throwIfAborted();
      return { id, outcome: 'failed', message: messageOf(err) };
    }
    if (saved === undefined || saved.results.length === 0) {
      return { id, outcome: 'unsaved' };
    }
    const { same, bricks } = compareResults(saved, now, dagboard.dag);
    return same ? { id, outcome: 'same' } : { id, outcome: 'differs', bricks };
  }

  private read(): Promise<Pin> {
    this.pin ??= this.store.get(ENVIRONMENT.type, ENVIRONMENT.id).then(({ object }) => readPin(object), (err: unknown) => {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        return { dagboards: new Map() };
      }
      this.pin = undefined;
      throw err;
    });
    return this.pin;
  }

  private async write(pin: Pin): Promise<void> {
    const dagboards = Object.fromEntries([...pin.dagboards].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const object: JsonObject = {
      '@type': ENVIRONMENT.type, ...(pin.release !== undefined && { release: pin.release }), ...(pin.dagboards.size > 0 && { dagboards }),
    };
    this.pin = Promise.resolve(pin);
    try {
      await this.store.save({ type: ENVIRONMENT.type, id: ENVIRONMENT.id, object });
    } catch (err) {
      this.pin = undefined;
      throw err;
    }
  }

  private serially<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }
}

// The pin as the store keeps it. Anything else in it is left out
function readPin(object: JsonObject | null): Pin {
  const { release, dagboards } = object ?? {};
  const needs = typeof dagboards === 'object' && dagboards !== null && !Array.isArray(dagboards) ? Object.entries(dagboards) : [];
  return {
    ...(typeof release === 'string' && isEnvironmentRelease(release) && { release }),
    dagboards: new Map(needs.filter((entry): entry is [string, string] => typeof entry[1] === 'string' && isEnvironmentRelease(entry[1]))),
  };
}

