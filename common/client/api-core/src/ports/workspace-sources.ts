// The sources of bricks and dagboards that the app reads and writes in place.

import type {
  AddSourceRequest, ApplyLibraryUpdateRequest, ApplyUpdateRequest, CheckLibraryUpdateRequest, CommitGitBrickRequest, CommitGitBrickResponse, CopyDagboardRequest, CopyDagboardResponse,
  EnvironmentCheck, EnvironmentStatus, GitVersionReview, GitVersions, LibraryNote, ListSourcesResponse, NeededLibraries, PinnedCommit,
  LibraryUpdateCheck, LibraryUpdateResult, LockHistory, LockRollback, PinnedCommitRequest, PublishGitBranchRequest, PublishGitBranchResponse, ReviewGitVersionRequest, RollBackLockRequest, Source, SourcePreview,
  SourceUpdateReview, SourceUsage, TrustGitVersionRequest, UpdateSourceRequest as UpdateWorkspaceSourceRequest,
} from '@microquant/contracts/sources';
import type { StorageFolderHandle } from '@microquant/contracts/storage';
import type { DagboardRef } from './dagboards.ts';

/**
 * The sources of bricks and dagboards side by side: the browser workspace, which is always
 * there, and the folders, cloud folders and git repos the user adds, each read-only or read-write,
 * whose bricks the app names `<namespace>/<module.path>`. Unlike Sources, which reads a place once
 * for an import, the app reads and writes these in place. Only the single-user edition has them:
 * backend-http has none. Each method rejects as the monoserver's does
 * (@microquant/contracts/sources), a refusal with its ErrorInfo: CROSS_SOURCE, READ_ONLY_SOURCE, BUILT_IN_SOURCE, NOT_A_WORKSPACE.
 */
export interface WorkspaceSources {
  /**
   * The browser workspace first, then the sources the user added, in the order they were added, the
   * kinds the user may add, and the built-in sources, the app's own libraries.
   */
  list(): Promise<ListSourcesResponse>;
  add(request: AddSourceRequest): Promise<Source>;
  /**
   * Adds back the app's default sources the workspace doesn't have, which list() names in
   * `missingDefaults`, each at the release the app names, and answers the sources then.
   */
  addDefaults?(): Promise<ListSourcesResponse>;
  /**
   * The source a request to add one names, as add() would add it, with where the environment it was
   * made in differs from the workspace's and the update the app proposes, adding nothing. Rejects as
   * add() does, but for those differences, and with NOT_A_WORKSPACE for a place that isn't a
   * dagboard workspace.
   */
  preview?(request: AddSourceRequest): Promise<SourcePreview>;
  /** Changes a source the user added: its local name, title or access. */
  update(request: UpdateWorkspaceSourceRequest): Promise<Source>;
  /**
   * Forgets a source the user added, and leaves its files as they are. The workspace keeps the
   * commits of it that dagboards pin, unless `removePinned`.
   */
  remove(namespace: string, options?: { removePinned?: boolean }): Promise<void>;
  /** The workspace's dagboards that use a source the user added, and its own, which removing it would take. */
  usage?(namespace: string): Promise<SourceUsage>;
  /** Copies or moves a dagboard to another source, pinning its git source's bricks it uses: the app never copies a brick between sources. */
  copyDagboard(request: CopyDagboardRequest): Promise<CopyDagboardResponse>;
  /** Commits the user's change to a git library's brick on a local branch, and pins the commit, for a dagboard to use instead. */
  commitGitBrick(request: CommitGitBrickRequest): Promise<CommitGitBrickResponse>;
  /**
   * Pushes the user's commits a brick is pinned to, to a repo of theirs on GitHub, with the token
   * HostTokens keeps for it, and pins the commit pushed there. A dry run answers what it
   * would send, and carries no token.
   */
  publishGitBranch(request: PublishGitBranchRequest): Promise<PublishGitBranchResponse>;
  /** A git library's commit the workspace keeps, with the tag it was pinned at, or null for one it doesn't keep. */
  pinnedCommit(request: PinnedCommitRequest): Promise<PinnedCommit | null>;
  /**
   * Asks the user for a folder to add, which the browser then lets the app read and write, and
   * answers with it, or undefined once they close the picker or don't allow writing. Only where the
   * browser has a folder picker, as Chromium on desktop does.
   */
  pickFolder?(): Promise<StorageFolderHandle | undefined>;
  /**
   * Asks the browser to let the app use a folder source again, as it asks after a reload, which
   * needs a click: to write there, or to read alone for a read-only source. Answers whether it may
   * now. With pickFolder.
   */
  allowFolder?(source: Source): Promise<boolean>;
  /**
   * Whether a git source may be a repo on a git server by its URL too: at an `https://`
   * URL, or `http://` on this device. add() then takes the repo's URL, and the server's own token,
   * which HostTokens keeps, or none.
   */
  gitServers?: boolean;
  /** What a source with versions, such as a git source, has now beside the version the app reads, file by file, for the user to review. */
  reviewUpdate(namespace: string): Promise<SourceUpdateReview>;
  /** Reads the source at the version its review answered as `to` from then on. */
  applyUpdate(request: ApplyUpdateRequest): Promise<Source>;
  /**
   * The note for a dagboard built with an older default library than the app's: both
   * versions, and the library bricks it uses that changed since, or null when it wasn't.
   */
  libraryNote?(ref: DagboardRef): Promise<LibraryNote | null>;
  /**
   * The git libraries' commits a dagboard pins whose code the user hasn't trusted, which its
   * bricks wait on: the user vets each, and trusts it with trustGitVersion.
   */
  neededLibraries?(ref: DagboardRef): Promise<NeededLibraries>;
  /**
   * A git library's version tags, and its default branch's head, as its host has them now,
   * by its repo, `<host>/<owner>/<repo>`. Rejects with RESOURCE_EXHAUSTED once the host's requests
   * without an account are used up.
   */
  gitVersions?(repo: string): Promise<GitVersions>;
  /**
   * What another commit of a git library changes from the one a dagboard's bricks are pinned to,
   * file by file, with the bricks' metadata at both where the repo keeps it, for the user to review
   * before they move to it. None of its code runs.
   */
  reviewGitVersion?(request: ReviewGitVersionRequest): Promise<GitVersionReview>;
  /** Keeps a git library's commit in the workspace, trusted, once the user reviewed it, so a dagboard's bricks may move to it. */
  trustGitVersion?(request: TrustGitVersionRequest): Promise<void>;
  /**
   * Checks each of the browser workspace's dagboards that uses a git library at another commit at
   * the one the user reviewed and trusted, `to`: its bricks' API there, then its results
   * recomputed there beside its saved ones. No dagboard changes. Rejects with UNTRUSTED_SOURCE for
   * a commit the user hasn't trusted, and FAILED_PRECONDITION for one the workspace doesn't keep or
   * one of the user's own.
   */
  checkLibraryUpdate?(request: CheckLibraryUpdateRequest): Promise<LibraryUpdateCheck>;
  /**
   * Moves the dagboards the user confirmed after checkLibraryUpdate, those that passed, to the
   * library's commit, which the workspace's lock pins from then on. Rejects as checkLibraryUpdate does.
   */
  applyLibraryUpdate?(request: ApplyLibraryUpdateRequest): Promise<LibraryUpdateResult>;
  /**
   * The states the workspace's lock has had, each the git libraries' commits its dagboards pinned,
   * the one it's in now first.
   */
  lockHistory?(): Promise<LockHistory>;
  /**
   * Keeps the commits of one of the lock's states again, and names the libraries whose commit
   * differs, each to check and apply with checkLibraryUpdate and applyLibraryUpdate. Rejects with
   * NOT_FOUND for a state the history doesn't have.
   */
  rollBackLock?(request: RollBackLockRequest): Promise<LockRollback>;
  /**
   * The release of the managed Python environment the workspace's lock pins, the one its bricks run
   * on, the app's, the update the app offers, and the libraries and dagboards brought in that need
   * a newer one.
   */
  environment?(): Promise<EnvironmentStatus>;
  /** Recomputes each of the workspace's dagboards on `release`, and compares it with its saved results. The lock stays. */
  checkEnvironment?(release: string): Promise<EnvironmentCheck>;
  /** Pins `release` in the workspace's lock, once the user confirmed its check, and runs the bricks on it from then on. */
  applyEnvironment?(release: string): Promise<EnvironmentStatus>;
}
