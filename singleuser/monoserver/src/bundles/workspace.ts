// Bundles of the workspace: exporting it, or chosen dagboards with the temporary
// bricks and snapshots they use, previewing what importing a bundle would do, and importing one
// through the object store and the function registry, so other tabs hear of what it writes.
// A dagboard's snapshot is a mq.dag.DagResults object stored under the dagboard's id. The whole
// workspace also takes the user's settings and the appearance with it. Export writes
// the repo layout, format 3 (repo.ts), and preview and import read it and formats 1 and 2.
// The workspace as a repo to share is that layout without what git ignores, under one folder.
//
// A bundle from outside the app, anything but a backup the user exported, opens untrusted:
// an untrusted import reads it for its preview, writing nothing and running none of its code, and
// the import the user trusts records where its dagboards came from (sources.ts). An update of
// dagboards from a source the user added takes the source's changes since, file by file,
// and keeps the user's own.
//
// The workspace as a repo to share is pushed to the repo it's shared in through the host's API, with
// the user's token, and the workspace keeps the commit of its last push to each repo, in
// the browser alone, so the next push sees whether the branch moved since.
//
// The outside widget packages installed go with the workspace: a whole workspace's
// export carries every one that passes its check, and an export of chosen dagboards the ones whose
// widgets they use. Import installs them as Install does, by name, replacing or skipping one
// installed already, as `conflicts` says, and leaving out one whose widget's type another widget
// has. A bundle from outside installs them once the user trusts it, as it writes its bricks.

import type {
  BundleConflicts, BundleImport, BundleOrigin, BundlePreview, DagboardSource, PushRepoRequest, RepoPush,
  SourceUpdate,
} from '@microquant/contracts/bundles';
import type { PackedCommit, PinnedCommit } from '@microquant/contracts/repo-layout';
import type { Dagboard } from '@microquant/contracts/shared/dagboard';
import type { FunctionMetadata } from '@microquant/contracts/shared/faasd';
import { DAGBOARD, SNAPSHOT } from '../store/service.ts';
import type { BundleFunction } from './format.ts';
import type { RepoContents, RepoLock } from './repo.ts';
import { BundlesContext, type ImportOptions, type WorkspaceBundlesOptions } from './workspace/context.ts';
import { WorkspaceExport, type LockOptions } from './workspace/export.ts';
import { WorkspaceImport } from './workspace/import.ts';
import { SourceUpdates } from './workspace/updates.ts';

export { DAGBOARD, SNAPSHOT };
export type { LockOptions } from './workspace/export.ts';
export { any, packAny, PUSHES, SETTINGS_ID, sharedSettings, stored, withDeviceSettings, withLibrary, type WorkspaceBundlesOptions } from './workspace/context.ts';

export class WorkspaceBundles {
  private readonly ctx: BundlesContext;
  private readonly exports: WorkspaceExport;
  private readonly imports: WorkspaceImport;
  private readonly updates: SourceUpdates;

  constructor(options: WorkspaceBundlesOptions) {
    this.ctx = new BundlesContext(options);
    this.exports = new WorkspaceExport(this.ctx);
    this.imports = new WorkspaceImport(this.ctx);
    this.updates = new SourceUpdates(this.ctx);
  }

  /**
   * The whole workspace as a bundle, in the repo layout, format 3: every dagboard, temporary brick
   * and data file, each dagboard's snapshot, the workspace's part of the user's settings, without
   * the device's, such as the theme and the export reminder's state, the appearance, the
   * dagboards' sources, in a backup, as its lock says, and the widget packages installed that pass
   * their check. With `dagboardIds`, only those dagboards, with the
   * temporary bricks they use, their snapshots, the data files their bricks name and the packages
   * of the widgets they use. A dagboard that isn't there is NOT_FOUND.
   */
  export(dagboardIds?: string[]): Promise<Uint8Array> {
    return this.exports.export(dagboardIds);
  }

  /**
   * The whole workspace as a repo to share: what export writes, without the snapshots that
   * git ignores, so without the results of the dagboards that don't keep them with them, under one
   * folder named after the workspace's library, so that the zip unzips into a working tree. It's
   * for other people, so its lock doesn't say it's a backup, and it leaves out where the user's
   * dagboards from outside came from: an app that opens it opens it untrusted.
   */
  exportRepo(): Promise<Uint8Array> {
    return this.exports.exportRepo();
  }

  /**
   * The files exportRepo() zips, by path in the repo, as a library's repo has them, without the
   * folder named after it: `library`'s, where given, else the workspace's.
   */
  async repoFiles(library?: string): Promise<Map<string, Uint8Array>> {
    return (await this.exports.repoFiles(library)).files;
  }

  /**
   * Pushes the workspace, as a repo to share holds it, to the default branch of `repo` with the
   * user's token for its host (git-push.ts), and keeps the commit it pushed, or the one that
   * already held the workspace, as the workspace's last push to the repo, which the next push
   * checks the branch against.
   */
  pushRepo(request: PushRepoRequest, token: string): Promise<RepoPush> {
    return this.exports.pushRepo(request, token);
  }

  /**
   * A pack of the git objects the workspace keeps of these commits, as an export carries them, and
   * what it carries of each, its tree and a local one's branch and base, by commit: none for a
   * commit it doesn't keep.
   */
  pack(commits: readonly string[]): Promise<{ pack: Uint8Array; packed: Map<string, PackedCommit> }> {
    return this.exports.pack(commits);
  }

  /**
   * Keeps the commits of `pins` the workspace doesn't keep yet, as the place the workspace is kept
   * in gives them, with a pin the user trusts: those with their trees from the pack `read` reads,
   * each object checked against its SHA-1, as an import checks them, and a repo's commit without
   * one by its pin alone, fetched from its repo when it's opened. Answers why each commit it can't
   * keep is refused, by commit.
   */
  keepPinned(pins: readonly PinnedCommit[], read: () => Promise<{ pack: Uint8Array; path: string } | undefined>): Promise<Map<string, string>> {
    return this.imports.keepPinned(pins, read);
  }

  /** What export writes, as writeRepo takes it. */
  contents(dagboardIds?: string[]): Promise<RepoContents> {
    return this.exports.contents(dagboardIds);
  }

  /** The workspace's library, as the user's settings name it, else `workspace`. */
  library(): Promise<string> {
    return this.exports.library();
  }

  /** The names of the app's libraries, whose bricks a repo's dagboards name `<library>/<module.path>`. */
  appLibraries(): string[] {
    return this.ctx.appLibraries();
  }

  /**
   * The lock of a repo with these dagboards and temporary bricks: the app's libraries the
   * dagboards use, with their versions, the runtime lock, and the git libraries' commits they pin,
   * each library's one commit with its name. A folder's lock is the same.
   */
  lock(dagboards: Dagboard[], functions: BundleFunction[], options?: LockOptions): Promise<RepoLock> {
    return this.exports.lock(dagboards, functions, options);
  }

  /** The git libraries' commits these dagboards pin, as their lock has them (lock()). */
  pinnedCommits(dagboards: Dagboard[], options?: LockOptions): Promise<PinnedCommit[]> {
    return this.exports.pinnedCommits(dagboards, options);
  }

  /**
   * A brick's metadata, as the runtime of the workspace's `.py` bricks reads it from its code: the
   * catalogue's Python. Rejects as the runtime does.
   */
  readMetadata(code: string): Promise<FunctionMetadata> {
    return this.ctx.readMetadata(code);
  }

  /**
   * What importing the bundle would do. Throws INVALID_ARGUMENT for a malformed bundle; a newer
   * format version, of the bundle or of a dagboard's file in it, isn't `readable`.
   */
  preview(bytes: Uint8Array): Promise<BundlePreview> {
    return this.imports.preview(bytes);
  }

  /**
   * Imports the bundle in one write: what already exists is replaced or skipped, as `conflicts`
   * says, and a dagboard written gets the bundle's snapshot, or none. The user's settings written
   * take the bundle's part of them and keep this browser's own device settings, with the bundle's as
   * starting values for those it has none of but the export reminder's state, and take a repo's
   * library, or keep the workspace's. A repo's bricks whose metadata `.dagboard/bricks/` doesn't
   * have for their code are read by their runtime first. Refuses a newer format version with FAILED_PRECONDITION, and a
   * malformed bundle, or a brick its runtime can't read, with INVALID_ARGUMENT, writing nothing. A
   * runtime or brick the app doesn't have stops nothing: it's in the answer.
   *
   * The dagboards written get their sources in the same write: with `source`, the file or
   * the origin the user trusted, with the hashes of the workspace's bricks each uses once imported, or without, a
   * backup's own record of each, or none. An `untrusted` import writes nothing, and reads no
   * brick's metadata, since its runtime would run the brick's code to: it answers what trusting the
   * bundle would do, with what its preview shows.
   *
   * The widget packages it carries are installed in the same write, from `source`, or from their
   * own file's name: one whose widget's type a built-in widget, another package installed or an
   * earlier one of the bundle's has is left out, and listed as skipped.
   */
  import(bytes: Uint8Array, conflicts: BundleConflicts, options?: ImportOptions): Promise<BundleImport> {
    return this.imports.import(bytes, conflicts, options);
  }

  /**
   * Where the dagboard came from, as the user trusted it, with the bricks whose code and the
   * widgets whose files another import has changed since (sources.ts), or null for one that didn't
   * come from outside.
   */
  source(dagboardId: string): Promise<DagboardSource | null> {
    return this.updates.source(dagboardId);
  }

  /**
   * Trusts the dagboard again, as it is: its source records the code of the workspace's bricks and
   * the files of the widgets it uses now, at this time. NOT_FOUND for a dagboard that isn't there,
   * or didn't come from outside.
   */
  trust(dagboardId: string): Promise<DagboardSource> {
    return this.updates.trust(dagboardId);
  }

  /** The sources of the workspace's dagboards that came from outside, as source() answers each, in id order. */
  listSources(): Promise<DagboardSource[]> {
    return this.updates.listSources();
  }

  /**
   * Updates the dagboards from a source the user added to what it has now: `bytes`, as
   * ReadSource read it at `origin`. Each of the dagboards, the bricks of the source they use once
   * updated, the source's data files and the outside widget packages it carries is
   * compared with what the source had when the user trusted it, the pin, and with what the
   * workspace has: where only the source changed it, its version replaces the workspace's, and
   * where the user did too, the user's is kept. So is a dagboard the source no longer has, and a
   * file the source didn't pin is kept unless the workspace doesn't have it. A package whose
   * widget's type a built-in widget or another package installed has isn't installed, as an import
   * leaves it out, and the answer says why. The answer lists a widget's files that change, each as
   * its diff. The dagboards' sources then record the new origin and
   * pin, and the code of the bricks they use, as trust() does, in the same write. An `untrusted` update writes
   * nothing and reads no brick's metadata: it answers what it would do, for the user's review.
   * NOT_FOUND for a dagboard that isn't there or didn't come from outside, and as import() for
   * the bundle.
   */
  update(dagboardIds: string[], bytes: Uint8Array, origin: BundleOrigin, options?: { untrusted?: boolean }): Promise<SourceUpdate> {
    return this.updates.update(dagboardIds, bytes, origin, options);
  }
}
