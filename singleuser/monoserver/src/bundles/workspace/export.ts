// The workspace's bundles (workspace.ts): exporting the workspace, as a bundle or a repo to share, and pushing it to the repo it's shared in.

import { create, toJson } from '@bufbuild/protobuf';
import type { PushRepoRequest, RepoPush } from '@microquant/contracts/bundles';
import { gitReference } from '@microquant/contracts/dgb';
import { packedPin, withLibraries, type PackedCommit, type PinnedCommit } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DagResultsSchema, type DagResults } from '@microquant/contracts/shared/dag';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import { RuntimeDescriptorSchema, type RuntimeDescriptor, type RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { dataPathsIn, namedDataFiles, valueDataPaths } from '../../registry/data-files.ts';
import type { DataFile } from '../../store/object-store.ts';
import { GitObjects } from '../../sources/git-objects.ts';
import { readPinOf } from '../../sources/pinned.ts';
import { DAGBOARD, SNAPSHOT } from '../../store/service.ts';
import { listed } from '../../widgets/installed.ts';
import { zip } from '../files.ts';
import { pushRepo } from '../git-push.ts';
import { APPEARANCE, bricksOf, runtimeKey, USER_SETTINGS, widgetTypesOf, type BundleDagboard, type BundleFunction, type BundleSettings } from '../format.ts';
import { committedResults, IGNORED, libraryOf, ownedPath, refOf, writeRepo, type RepoContents, type RepoLock, type RepoWidget } from '../repo.ts';
import { readStoredSources, type SourceRecord } from '../sources.ts';
import { BundlesContext, PUSHES, SETTINGS_ID, sharedSettings, stored } from './context.ts';

/** What a lock's libraries follow. */
export interface LockOptions {
  /** The pins of the lock the files the lock goes with were written with, such as a folder's. Default: none, for files all written now. */
  previous?: readonly PinnedCommit[];
  /** The library the files' own bricks are, besides the app's. Default: the workspace's. */
  taken?: readonly string[];
}

/** Export and push, for WorkspaceBundles. */
export class WorkspaceExport {
  private readonly ctx: BundlesContext;

  constructor(ctx: BundlesContext) {
    this.ctx = ctx;
  }

  async export(dagboardIds?: string[]): Promise<Uint8Array> {
    return zip(await writeRepo(await this.contents(dagboardIds)));
  }

  async exportRepo(): Promise<Uint8Array> {
    const { library, files } = await this.repoFiles();
    return zip(new Map([...files].map(([path, bytes]) => [`${library}/${path}`, bytes])));
  }

  async pushRepo({ repo, message: text, onTop }: PushRepoRequest, token: string): Promise<RepoPush> {
    const { library, files } = await this.repoFiles();
    const name = `${repo.host}/${repo.path}`;
    const pushes = await this.pushes();
    const push = await pushRepo(
      repo, { files, owned: (path) => ownedPath(library, path), message: text, token, last: pushes[name], ...(onTop === true && { onTop }) }, this.ctx.git,
    );
    if (push.kind !== 'moved' && pushes[name] !== push.commit) {
      await this.ctx.store.save({ type: PUSHES.type, id: PUSHES.id, object: { '@type': PUSHES.type, ...pushes, [name]: push.commit } });
    }
    return push;
  }

  // The commit of the last push to each repo
  private async pushes(): Promise<Record<string, string>> {
    try {
      const { object } = await this.ctx.store.get(PUSHES.type, PUSHES.id);
      return Object.fromEntries(Object.entries(object ?? {}).filter((entry): entry is [string, string] => entry[0] !== '@type' && typeof entry[1] === 'string'));
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        return {};
      }
      throw err;
    }
  }

  /**
   * The files of the workspace as a repo to share, by path in the repo, with its library, `library`
   * where given, and the git objects of the commits its dagboards pin, so a clone runs them without
   * their repos
   */
  async repoFiles(library?: string): Promise<{ library: string; files: Map<string, Uint8Array> }> {
    const contents: RepoContents = { ...(await this.contents()), backup: false, sources: new Map(), ...(library !== undefined && { library }) };
    const files = [...(await writeRepo(contents))].filter(([path]) => !IGNORED.some((ignored) => path.startsWith(ignored)));
    return { library: contents.library, files: new Map(files) };
  }

  /**
   * What an export of these dagboards, or the whole workspace, writes, with the git objects of the
   * commits they pin.
   */
  async contents(dagboardIds?: string[]): Promise<RepoContents> {
    const records = dagboardIds === undefined
      ? await this.ctx.store.list(DAGBOARD)
      : await Promise.all([...new Set(dagboardIds)].map(async (id) => ({ id, ...(await this.ctx.store.get(DAGBOARD, id)) })));
    const userSettings = await this.ctx.stored(UserSettingsSchema, USER_SETTINGS, SETTINGS_ID);
    const committed = committedResults(userSettings);
    const dagboards: (BundleDagboard & { results: boolean })[] = [];
    for (const { id, object, metadata } of records) {
      const dagboard = stored(DagboardSchema, DAGBOARD, object);
      if (dagboard !== undefined) {
        dagboards.push({ id, dagboard, searchMetadata: metadata.searchMetadata, snapshot: await this.snapshot(id), results: committed.has(id) });
      }
    }
    const used = new Set(dagboards.flatMap(({ dagboard }) => bricksOf(dagboard)));
    const functions = (await this.ctx.registry.temporaryBricks())
      .filter(({ functionId }) => dagboardIds === undefined || used.has(functionId))
      .map(({ functionId, info }) => ({ id: functionId, info }));
    const whole = dagboardIds === undefined;
    const sources = whole ? await readStoredSources(this.ctx.store) : new Map<string, SourceRecord>();
    const exported = new Set(dagboards.map(({ id }) => id));
    const lock = await this.lock(dagboards.map(({ dagboard }) => dagboard), functions);
    const objects = lock.commits !== undefined ? await this.pack(lock.commits.map(({ commit }) => commit)) : undefined;
    const packed = objects?.packed ?? new Map();
    return {
      backup: whole,
      library: libraryOf(userSettings, this.ctx.appLibraries()),
      appLibraries: this.ctx.appLibraries(),
      lock: packed.size === 0 ? lock : { ...lock, commits: lock.commits!.map((pin) => packedPin(pin, packed)) },
      ...(objects !== undefined && packed.size > 0 && { pack: objects.pack }),
      dagboards,
      bricks: functions.map(({ id, info }) => ({ id, code: info.code, ...(info.metadata !== undefined && { metadata: info.metadata }) })),
      data: whole ? await this.ctx.store.dataFiles() : await this.namedData(dagboards.map(({ dagboard }) => dagboard), functions),
      settings: whole ? await this.settings() : {},
      sources: new Map([...sources].filter(([id]) => exported.has(id))),
      widgets: await this.exportedWidgets(whole ? undefined : new Set(dagboards.flatMap(({ dagboard }) => widgetTypesOf(dagboard)))),
    };
  }

  /** A pack of the git objects the workspace keeps of these commits, and what it carries of each, by commit (GitObjects.pack). */
  pack(commits: readonly string[]): Promise<{ pack: Uint8Array; packed: Map<string, PackedCommit> }> {
    return new GitObjects(this.ctx.store).pack(commits);
  }

  // The packages installed that pass their check, as a repo carries them, each in its folder:
  // all of them, or those whose widget's type is in `types`, with their references at the sources
  // they came from, which the workspace's own widgets don't have
  private async exportedWidgets(types?: Set<string>): Promise<RepoWidget[]> {
    const widgets: RepoWidget[] = [];
    for (const stored of await this.ctx.widgets.stored()) {
      const { pkg } = await listed(stored);
      if (pkg !== undefined && (types === undefined || types.has(pkg.manifest.widget.subType))) {
        const ref = stored.record.own === true ? undefined : refOf(stored.record, stored.record.ref);
        widgets.push({ pkg, ...(ref !== undefined && { ref }) });
      }
    }
    return widgets;
  }

  // The data files that chosen dagboards' bricks read: those their temporary bricks' code
  // names, and those the dagboards' values or the bricks' defaults name as strings (data-files.ts)
  private async namedData(dagboards: Dagboard[], functions: BundleFunction[]): Promise<DataFile[]> {
    const values = [
      ...functions.map(({ info }) => (info.metadata === undefined ? null : toJson(FunctionMetadataSchema, info.metadata))),
      ...dagboards.map((dagboard) => toJson(DagboardSchema, dagboard)),
    ];
    const texts = [...functions.map(({ info }) => info.code), ...values.map((value) => JSON.stringify(value))];
    const named = new Set([...texts.flatMap(dataPathsIn), ...valueDataPaths(values)]);
    const files: DataFile[] = [];
    for (const path of namedDataFiles(named, await this.ctx.store.dataPaths())) {
      const bytes = await this.ctx.store.dataFile(path);
      if (bytes !== undefined) {
        files.push({ path, bytes });
      }
    }
    return files;
  }

  async library(): Promise<string> {
    return libraryOf(await this.ctx.stored(UserSettingsSchema, USER_SETTINGS, SETTINGS_ID), this.ctx.appLibraries());
  }

  async lock(dagboards: Dagboard[], functions: BundleFunction[], options: LockOptions = {}): Promise<RepoLock> {
    const used = new Set(dagboards.flatMap(bricksOf).map((id) => /^_root\.lib\/([^/]+)\//.exec(id)?.[1]).filter((name) => name !== undefined));
    const commits = await this.pinnedCommits(dagboards, options);
    // The release of the managed Python environment it runs on
    const environment = await this.ctx.environment?.locked();
    return {
      libraries: this.ctx.registry.libraries().filter(({ name }) => used.has(name)),
      runtimes: await this.runtimeLock(dagboards, functions),
      ...(commits.length > 0 && { commits }),
      ...(environment !== undefined && { environment }),
    };
  }

  // The git libraries' commits the dagboards pin, each with the tag the workspace's pin has,
  // or marked local, for the user's own commit, and with its library when it's that
  // library's one commit in the lock, which the dagboards' files then name it by
  async pinnedCommits(dagboards: Dagboard[], { previous = [], taken }: LockOptions = {}): Promise<PinnedCommit[]> {
    const commits = new Map<string, PinnedCommit>();
    for (const id of dagboards.flatMap(bricksOf)) {
      const git = gitReference(id);
      // Both hosts read a repo's path in any case
      const repo = git?.repo.toLowerCase();
      if (git !== undefined && !commits.has(`${repo}@${git.commit}`)) {
        const pin = await readPinOf(this.ctx.store, repo!, git.commit);
        commits.set(`${repo}@${git.commit}`, {
          repo: repo!, commit: git.commit, ...(pin?.tag !== undefined && { tag: pin.tag }), ...(pin?.local === true && { local: true }),
        });
      }
    }
    // Each commit's library, as the lock the files were written with names it, or as the commit's
    // pyproject.toml does where the workspace can open it
    const names = new Map<string, string>(previous.flatMap(({ repo, commit, library }) => (library === undefined ? [] : [[`${repo}@${commit}`, library]])));
    for (const [key, { repo, commit }] of commits) {
      const library = names.has(key) ? undefined : await this.ctx.pinnedLibrary(repo, commit);
      if (library !== undefined) {
        names.set(key, library);
      }
    }
    return withLibraries([...commits.values()], names, { previous, taken: [...this.ctx.appLibraries(), ...(taken ?? [await this.library()])] });
  }

  private snapshot(id: string): Promise<DagResults | undefined> {
    return this.ctx.stored(DagResultsSchema, SNAPSHOT, id);
  }

  // The workspace's part of the user's settings, without the device's, and the appearance, each when it's there
  private async settings(): Promise<BundleSettings> {
    const [userSettings, appearance] = await Promise.all([
      this.ctx.stored(UserSettingsSchema, USER_SETTINGS, SETTINGS_ID), this.ctx.stored(AppearanceSchema, APPEARANCE, SETTINGS_ID),
    ]);
    return {
      ...(userSettings !== undefined && { user: { id: SETTINGS_ID, userSettings: sharedSettings(userSettings) } }),
      ...(appearance !== undefined && { appearance: { id: SETTINGS_ID, appearance } }),
    };
  }

  // The runtime lock of these dagboards and temporary bricks: the runtimes of the bricks, and of
  // the library bricks the dagboards use
  private async runtimeLock(dagboards: Dagboard[], functions: BundleFunction[]): Promise<RuntimeDescriptor[]> {
    const copied = new Set(functions.map(({ id }) => id));
    const runtimeIds = functions.map(({ info }) => info.metadata?.runtimeEnvId);
    for (const id of new Set(dagboards.flatMap(bricksOf))) {
      if (!copied.has(id)) {
        runtimeIds.push(await this.ctx.registry.get(id).then(({ metadata }) => metadata?.runtimeEnvId, () => undefined));
      }
    }
    return this.describe(runtimeIds);
  }

  // Each runtime as the catalogue describes it, or by its id alone when the catalogue doesn't have it
  private describe(ids: (RuntimeEnvironmentId | undefined)[]): RuntimeDescriptor[] {
    const catalogue = this.ctx.catalogue();
    const lock = new Map<string, RuntimeDescriptor>();
    for (const id of ids) {
      if (id !== undefined && !lock.has(runtimeKey(id))) {
        lock.set(runtimeKey(id), catalogue.get(runtimeKey(id)) ?? create(RuntimeDescriptorSchema, { id }));
      }
    }
    return [...lock.values()];
  }
}
