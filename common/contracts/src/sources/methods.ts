// The Sources service's methods, each named by its request and what it answers.

const SERVICE = 'singleuser.Sources';

/** ListSourcesRequest → ListSourcesResponse: the browser's workspace first, then the others in the order they were added, and the built-in ones. */
export const SOURCES_LIST = `${SERVICE}/List`;
/** AddSourceRequest → Source. */
export const SOURCES_ADD = `${SERVICE}/Add`;
/**
 * AddSourceRequest → SourcePreview: finds the source as Add does, refusing what Add refuses but for
 * its environment, and compares the environment it was made in with the workspace's, adding
 * nothing, so the user sees where they differ before it's added.
 */
export const SOURCES_PREVIEW = `${SERVICE}/Preview`;
/** UpdateSourceRequest → Source: its local name, title or access. */
export const SOURCES_UPDATE = `${SERVICE}/Update`;
/**
 * RemoveSourceRequest → {}: the app forgets the source, and leaves its files as they are. A built-in
 * source is refused, with BUILT_IN_SOURCE. A default source may be removed, and added back.
 */
export const SOURCES_REMOVE = `${SERVICE}/Remove`;
/**
 * {} → ListSourcesResponse: adds back the app's default sources that the workspace doesn't have, as
 * List's missingDefaults names them, each at the release the app names, and answers the list.
 */
export const SOURCES_ADD_DEFAULTS = `${SERVICE}/AddDefaults`;
/** SourceUsageRequest → SourceUsage: the workspace's dagboards that removing a source would break, and its own, which leave with it. */
export const SOURCES_USAGE = `${SERVICE}/Usage`;
/** CopyDagboardRequest → CopyDagboardResponse: copies or moves a dagboard to another source, pinning its git source's bricks it uses. */
export const SOURCES_COPY_DAGBOARD = `${SERVICE}/CopyDagboard`;
/** ReviewUpdateRequest → SourceUpdateReview: what a source has now that the app doesn't read yet, such as a git source's newer commit, for the user to review. */
export const SOURCES_REVIEW_UPDATE = `${SERVICE}/ReviewUpdate`;
/** ApplyUpdateRequest → Source: the app reads the source at the version the user reviewed from then on. */
export const SOURCES_APPLY_UPDATE = `${SERVICE}/ApplyUpdate`;
/**
 * LibraryNoteRequest → LibraryNote, or null: the default library a dagboard was built with, when
 * it's older than the app's.
 */
export const SOURCES_LIBRARY_NOTE = `${SERVICE}/LibraryNote`;
/**
 * CommitGitBrickRequest → CommitGitBrickResponse: the user's change to a git library's brick, as a
 * commit only the workspace has, on a local branch.
 */
export const SOURCES_COMMIT_GIT_BRICK = `${SERVICE}/CommitGitBrick`;
/**
 * GitVersionsRequest → GitVersions: a git library's version tags and its default branch's head, which
 * the editor offers its bricks' other versions from.
 */
export const SOURCES_GIT_VERSIONS = `${SERVICE}/GitVersions`;
/**
 * ReviewGitVersionRequest → GitVersionReview: what another commit of a git library changes from the
 * one a dagboard's bricks are pinned to, file by file, with its bricks' metadata, for the user to
 * review before a dagboard moves to it, and from a commit of the user's, the changes it
 * leaves out.
 */
export const SOURCES_REVIEW_GIT_VERSION = `${SERVICE}/ReviewGitVersion`;
/**
 * TrustGitVersionRequest → {}: the workspace keeps a git library's commit, trusted, once the user
 * reviewed it, so a dagboard's bricks may move to it and run.
 */
export const SOURCES_TRUST_GIT_VERSION = `${SERVICE}/TrustGitVersion`;
/**
 * PublishGitBranchRequest, with the token of the host it pushes to in HOST_TOKEN_METADATA, but for
 * a dry run → PublishGitBranchResponse: pushes the user's local commits to a repo of theirs.
 */
export const SOURCES_PUBLISH_GIT_BRANCH = `${SERVICE}/PublishGitBranch`;
/**
 * CheckLibraryUpdateRequest → LibraryUpdateCheck: checks each dagboard of the workspace that uses a
 * git library at another commit at the commit the user reviewed and trusted, or at their own
 * fork of it: its bricks' API there, and its results recomputed there beside its saved ones. No
 * dagboard changes.
 */
export const SOURCES_CHECK_LIBRARY_UPDATE = `${SERVICE}/CheckLibraryUpdate`;
/**
 * ApplyLibraryUpdateRequest → LibraryUpdateResult: moves the dagboards the user confirmed after the
 * check, those that passed, to the library's commit, which the workspace's lock pins from then on.
 */
export const SOURCES_APPLY_LIBRARY_UPDATE = `${SERVICE}/ApplyLibraryUpdate`;
/**
 * {} → LockHistory: the states the workspace's lock has had, each the git libraries' commits its
 * dagboards pinned, the one it's in now first, which the workspace records first where it's new.
 */
export const SOURCES_LOCK_HISTORY = `${SERVICE}/LockHistory`;
/**
 * RollBackLockRequest → LockRollback: the workspace keeps the commits of one of the lock's states
 * again, and names the libraries whose commit differs, each to check and apply as a library's
 * update, so the dagboards that pass move back. NOT_FOUND for a state the history doesn't have.
 */
export const SOURCES_ROLL_BACK_LOCK = `${SERVICE}/RollBackLock`;
/**
 * PinnedCommitRequest → PinnedCommit, or null: a git library's commit the workspace keeps, as a
 * pinned brick's page names it.
 */
export const SOURCES_PINNED_COMMIT = `${SERVICE}/PinnedCommit`;
/**
 * LibraryNoteRequest → NeededLibraries: the git libraries' commits a dagboard pins whose code the
 * user hasn't trusted yet, which its bricks wait on, for the user to vet one by one.
 */
export const SOURCES_NEEDED_LIBRARIES = `${SERVICE}/NeededLibraries`;

/**
 * {} → EnvironmentStatus: the release of the managed Python environment the workspace's lock pins
 * and runs on, and the update the app offers, where it ships a newer release or a library the
 * workspace uses needs one.
 */
export const SOURCES_ENVIRONMENT = `${SERVICE}/Environment`;
/**
 * CheckEnvironmentRequest → EnvironmentCheck: recomputes the workspace's dagboards on a release the
 * app has, in a draft of the workspace, and compares each with its saved results. The lock stays.
 */
export const SOURCES_CHECK_ENVIRONMENT = `${SERVICE}/CheckEnvironment`;
/**
 * ApplyEnvironmentRequest → EnvironmentStatus: the lock pins a release the app has, once the user
 * confirmed its check, and the workspace's bricks run on it from then on.
 */
export const SOURCES_APPLY_ENVIRONMENT = `${SERVICE}/ApplyEnvironment`;
