// The sources of bricks and dagboards side by side: the browser workspace, which is always
// there, and the sources the user adds, each through its kind's driver (driver.ts), read-only or
// read-write. Each source is a workspace's store, so its own bricks are `_private/<name>` inside
// it, as the browser workspace's are, and the app names them `<namespace>/<name>`: the store's
// gateway methods and the registry ask this for the source a bucket or a brick's id names.
//
// A dagboard uses the bricks of its own source, the app's libraries' and git libraries'.
// Saving one into a source maps its ids to the source's own, and refuses one that uses another
// plain-file source's bricks with CROSS_SOURCE, naming them. A git source's brick is pinned instead
// to the commit the source is at, `<repo>@<commit>/<module.path>`, which the workspace's git objects
// keep until no dagboard pins it (pinned.ts, git-objects.ts), and runs in hosts of its own once the
// user trusts it. A dagboard may use several commits of one git library, each in hosts of its own.
// 
// The app never copies a brick between sources, since a copy can't carry what its code imports:
// a dagboard copied or moved to another source pins its git source's bricks, and one that
// uses its plain-file source's own bricks stays there. A copy carries the data files the dagboard
// and its bricks name, and refuses one the other source has with other bytes, rather than replacing
// it. Writes to a source the app may not write are refused with READ_ONLY_SOURCE. A source's access
// is found from its place, as it's added, and again on each read of its status, which
// keeps a change in its record.
//
// A source whose code came from outside the app, as a git repo's does, or a cloud folder someone
// else made, is untrusted: its
// bricks run in the runtime hosts its connection has, of its own, and a dagboard's copy out
// of it is refused with UNTRUSTED_SOURCE unless it says the user trusts what it carries, which a dry
// run shows first. A dagboard copied out of one then records where it came from, as an import from
// there does (bundles/sources.ts). A source with versions, such as a git repo's commits, answers
// what a newer one changes for the user's review, and is read at that version once the user
// applies it, in this tab and, as its record changes, in the others.
//
// A source the user adds is a dagboard workspace already, in a repo or a folder (workspace-files.ts):
// a repo of plain code is converted into a dagboard instead, and an empty folder may keep the
// workspace but isn't a source. Its preview, before it's added, compares the environment its lock
// and library say it was made in with the workspace's, release and packages, and what its R
// libraries' DESCRIPTIONs require with the app's R environment, and proposes the update of the
// workspace's release where the app has the one it needs (environment-differences.ts). A source whose bricks can't run here,
// with a package off either allow-list or a release newer than the app's, is added only once the
// user accepts that.
//
// The app's own libraries are built-in sources, listed by name and version, which the
// user can't change or remove. Where the app has default sources instead, a new workspace starts
// with them, as git sources at the release tags the app names (default.ts): listed after the
// sources the user added, read-only and trusted, with the sample dagboards they hold, and the
// user's to remove, add back, or move to a newer release. Removing a source the user added keeps the commits of it that the
// workspace's dagboards pin, so they keep working, unless the user removes those too, which leaves
// their bricks missing; usage() names those dagboards first.
//
// The browser workspace's bricks keep their ids, `_private/<name>`, which `workspace/<name>` names
// too, and its dagboards theirs, so an existing workspace keeps working as it is; where
// it's kept, in the browser or in a folder too, is its status.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import type { ShareCheck } from '@microquant/contracts/storage';
import type {
  BuiltInSource, CommitGitBrickRequest, CommitGitBrickResponse, CopyDagboardRequest, CopyDagboardResponse,
  GitVersionReview, GitVersions, LibraryNote, LibraryNoteRequest, NeededLibraries, PinnedCommit, PinnedCommitRequest, PublishGitBranchRequest,
  PublishGitBranchResponse, ReviewGitVersionRequest, TrustGitVersionRequest,
} from '@microquant/contracts/sources';
import type { BrickImports } from '../registry/imports.ts';
import type { OpenSource, SourcesOptions } from './sources/context.ts';
import { SourceDagboards } from './sources/dagboards.ts';
import { GitCommits } from './sources/git-commits.ts';
import { SourceLibraries } from './sources/libraries.ts';
import { SourceSet } from './sources/source-set.ts';

export { BROWSER_TITLE, type OpenSource, type SourcesChange, type SourcesOptions } from './sources/context.ts';

/**
 * The sources of bricks and dagboards. Each public method delegates to the part of its area, in
 * sources/, over one SourcesContext, which holds the options, the records of the sources the user
 * added and their connections. It extends SourceSet (sources/source-set.ts), the sources
 * themselves, with what they hold: their dagboards, the pinned commits, a git library's versions
 * and commits, and the libraries.
 */
export class Sources extends SourceSet {
  private readonly dagboards: SourceDagboards;
  private readonly commits: GitCommits;
  private readonly libraries: SourceLibraries;

  constructor(options: SourcesOptions) {
    super(options);
    this.dagboards = new SourceDagboards(this.ctx, this.pins);
    this.commits = new GitCommits(this.ctx);
    this.libraries = new SourceLibraries(this.ctx, this.pins);
  }

  // Dagboards (sources/dagboards.ts)
  /** Throws FAILED_PRECONDITION, with READ_ONLY_SOURCE, unless the app may write the source's bricks and dagboards now. */
  checkWritable(source: OpenSource): Promise<void> {
    return this.dagboards.checkWritable(source);
  }

  /**
   * A dagboard of a source, stored, as the app sees it: its own bricks, `_private/<name>` in the
   * store, are `<namespace>/<name>`, and the browser workspace's are as they are. The bricks of the
   * libraries the app names short (SourcesOptions.shortLibraries) are `<library>/<module.path>`,
   * in every source's dagboards.
   */
  appDagboard(source: OpenSource, object: JsonObject | null): JsonObject | null {
    return this.dagboards.appDagboard(source, object);
  }

  /**
   * A dagboard the app saves into a source, as the source stores it: its own bricks as
   * `_private/<name>`, the app's libraries' by their stored ids, `_root.lib/<library>/<module.path>`,
   * in whichever form it names them, and a git source's pinned, `<repo>@<commit>/<module.path>`,
   * to the commit of its library that the workspace runs (SourcePins.workspaceCommit) where that
   * commit has the brick, and otherwise to the commit the source is at, whose files the workspace
   * keeps from then on, with the source's version tag, if it was added at one. Throws FAILED_PRECONDITION, with CROSS_SOURCE,
   * when it uses another plain-file source's bricks: a dagboard uses its own source's, the app's
   * libraries' and git libraries', of one commit or several of each. Throws
   * UNAVAILABLE when the app can't read a git source it pins now. An id that's no source's, such
   * as a missing brick's reference, stays as it is.
   * @param title the dagboard's title, its id, for the refusals
   */
  storedDagboard(source: OpenSource, title: string, object: JsonValue | undefined): Promise<JsonValue | undefined> {
    return this.dagboards.storedDagboard(source, title, object);
  }

  /**
   * Copies a dagboard into another source, with the data files it and its bricks name, and its
   * snapshot and picture, and with `move`, deletes it from its source then. No brick's code is
   * copied: a git source's bricks it uses are pinned to the commit the source is at, as a
   * save pins them, and a plain-file source's dagboard that uses its source's own bricks is refused,
   * naming them, since a copy of a brick can't carry what it imports. Throws INVALID_ARGUMENT for
   * the same source, NOT_FOUND for a dagboard that isn't there, ALREADY_EXISTS for one the other
   * source has, or a data file it has with other bytes, and as checkWritable() does. A copy out of
   * an untrusted source records where it came from, its origin, which the user trusted.
   */
  copyDagboard(request: CopyDagboardRequest): Promise<CopyDagboardResponse> {
    return this.dagboards.copyDagboard(request);
  }

  /**
   * Where the dagboard titled `dagboard` of the source the user added with the namespace `bucket`
   * lives, for Share's link, as its connection says. NOT_FOUND for a bucket that names no such
   * source, UNAVAILABLE for one the app can't read now, and FAILED_PRECONDITION for one whose
   * place a link can't name.
   */
  share(bucket: string, dagboard: string): Promise<ShareCheck> {
    return this.dagboards.share(bucket, dagboard);
  }

  // Pinning (sources/pins.ts)
  /**
   * The reference that pins a git source's brick, `<namespace>/<module.path>`, to the commit the
   * source is at, `<repo>@<commit>/<module.path>`, with that commit kept in the workspace from then
   * on, as a dagboard saved with the brick pins it, or undefined for an id that's no git source's
   * brick. Throws UNAVAILABLE when the app can't read the source now.
   */
  pinnedReference(functionId: string): Promise<string | undefined> {
    return this.pins.pinnedReference(functionId);
  }

  /**
   * Drops the git libraries' commits that no dagboard pins any more, but for those kept in the
   * last hour, which a save may be about to pin. It drops none while a source the user added
   * can't be read, since its dagboards may pin them.
   */
  prunePinned(): Promise<void> {
    return this.pins.prunePinned();
  }

  // Git versions, commits and publishing (sources/git-commits.ts)
  /**
   * A git library's version tags, and its default branch's head, as its host has them now, for the
   * editor's Replace brick…. Throws INVALID_ARGUMENT for a repo that isn't one on GitHub or
   * GitLab, UNAVAILABLE without git sources, and as reading the host does: RESOURCE_EXHAUSTED once
   * its requests without an account are used up. With them, the commits of the repo's that only
   * the workspace has, and the base of each it knows.
   */
  gitVersions(repo: string): Promise<GitVersions> {
    return this.commits.gitVersions(repo);
  }

  /**
   * What another commit of a git library changes from the one a dagboard's bricks are pinned to,
   * file by file, with the bricks' metadata at both where the repo keeps it, for the user to review
   * before the bricks move to it. None of its code runs. From a commit of the user's, the
   * changes of theirs it leaves out too, which it doesn't merge. Throws INVALID_ARGUMENT for
   * a commit that isn't a full sha, FAILED_PRECONDITION for a move to a commit only the workspace
   * has, which the host can't compare, or from one whose base it doesn't keep, and as gitVersions() does.
   */
  reviewGitVersion(request: ReviewGitVersionRequest): Promise<GitVersionReview> {
    return this.commits.reviewGitVersion(request);
  }

  /**
   * Keeps a git library's commit in the workspace, trusted, with the version tag the user chose it
   * by, once the user reviewed it, so a dagboard's bricks may move to it and run, as a
   * source's update the user applied is kept. Throws INVALID_ARGUMENT for a commit that
   * isn't a full sha, or a tag that isn't a version tag.
   */
  trustGitVersion(request: TrustGitVersionRequest): Promise<void> {
    return this.commits.trustGitVersion(request);
  }

  /**
   * A git library's commit the workspace keeps, pinned, with the tag it was pinned at and whether
   * it's the user's own, or null for one it doesn't keep.
   */
  pinnedCommit(request: PinnedCommitRequest): Promise<PinnedCommit | null> {
    return this.commits.pinnedCommit(request);
  }

  /**
   * Commits the user's change to a git library's brick, `<repo>@<commit>/<module.path>`, on top of
   * that commit, as a commit only the workspace has, on a local branch: the library's whole
   * tree with the brick changed, so its imports of the library stay as they were. The workspace
   * keeps it, pinned and trusted, as the user's own change to code they trusted, and a dagboard pins
   * it as it pins the repo's. Throws INVALID_ARGUMENT for an id that isn't a pinned brick's,
   * NOT_FOUND for a commit the workspace doesn't keep, or a brick it hasn't, FAILED_PRECONDITION,
   * with UNTRUSTED_SOURCE, for one whose code the user hasn't trusted, and UNAVAILABLE without git sources.
   */
  commitGitBrick(request: CommitGitBrickRequest): Promise<CommitGitBrickResponse> {
    return this.commits.commitGitBrick(request);
  }

  /**
   * Publishes the user's commits that a brick is pinned to, `<repo>@<commit>/<module.path>`, to
   * `to`, a repo of theirs on GitHub, on a branch named as their local one, with `token`,
   * and pins the commit pushed there, trusted, as the user's own code, so a dagboard pins the brick
   * there in place of the local commit, which stays. A dry run, with no token, answers what the push
   * would send. Throws as commitGitBrick() does, FAILED_PRECONDITION for a push of the repo's own
   * commit, and as pushing does.
   */
  publishGitBranch(request: PublishGitBranchRequest, token?: string): Promise<PublishGitBranchResponse> {
    return this.commits.publishGitBranch(request, token);
  }

  // Libraries (sources/libraries.ts)
  /** The built-in sources, the app's own libraries but for those its default sources hold, by name, each at its version and the tag of its release. */
  builtIn(): BuiltInSource[] {
    return this.libraries.builtIn();
  }

  /**
   * What a git library's bricks may import: their own library, and no other brick
   * library the app knows, the browser workspace's, a source's the user added or a pinned
   * commit's, but for the app's libraries, which ship with the runtime. Undefined for a source
   * that isn't a git library's, whose bricks import as before.
   */
  brickImports(source: OpenSource): Promise<BrickImports | undefined> {
    return this.libraries.brickImports(source);
  }

  /**
   * The library a git library's commit the workspace keeps is, as its `pyproject.toml` names it, or
   * undefined for a commit it doesn't keep, whose code the user hasn't trusted, or that it can't open now.
   */
  pinnedLibrary(repo: string, commit: string): Promise<string | undefined> {
    return this.libraries.pinnedLibrary(repo, commit);
  }

  /**
   * The note for a dagboard of the source an object store request's bucket names, when the
   * default library it was built with is older than the app's, or null. Throws NOT_FOUND
   * when the source has no such dagboard.
   */
  libraryNote(request: LibraryNoteRequest): Promise<LibraryNote | null> {
    return this.libraries.libraryNote(request);
  }

  /**
   * The git libraries' commits a dagboard of the source an object store request's bucket names pins
   * whose code the user hasn't trusted, with the bricks of each it uses: a commit the
   * workspace doesn't keep, or keeps from outside the app, untrusted, as a bundle's import keeps it.
   * A commit a git source the user added is at counts as trusted, and is kept, as a save pinning it
   * keeps it. Throws NOT_FOUND when the source has no such dagboard.
   */
  neededLibraries(request: LibraryNoteRequest): Promise<NeededLibraries> {
    return this.libraries.neededLibraries(request);
  }
}
