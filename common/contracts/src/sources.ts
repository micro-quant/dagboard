// The single-user edition's sources of bricks and dagboards, side by side: the browser's
// workspace, which is always there, and the folders and git repos the user adds, each a dagboard
// repo in the repo layout that the app reads in place, read-only or read-write.
//
// Each source has a namespace. A published source's is its canonical URI, such as a public GitHub
// repo's `github.com/<owner>/<repo>`, which no other source can share. Any other source's is a
// local name, unique in this workspace only, which never appears in a `.dgb` file: a file names
// its own source's bricks by their module path alone (dgb.ts). In the app, a source's brick is
// `<namespace>/<module.path>`. The browser's own bricks keep their stored ids, `_private/<name>`,
// which `workspace/<name>` names too.
//
// A dagboard uses the bricks of its own source, the app's built-in libraries and git libraries,
// whose bricks it pins to a commit, `<repo>@<commit>/<module.path>` (dgb.ts), and no other
// plain-file source's: saving one that refers to another plain-file source's brick is refused,
// with CROSS_SOURCE. The app never copies a brick between sources, since a copy can't carry what its
// code imports: copying or moving a dagboard to another source pins its git source's
// bricks, and is refused for a plain-file source's dagboard that uses its own bricks.
//
// A git source is read at a pinned commit, and the app reads a newer one only once the user has
// reviewed what it changes, file by file. A source whose code came from outside the app,
// as a git repo's does, is untrusted: its bricks run in runtime hosts of their own,
// and a dagboard's copy out of it says that the user trusts what it carries, as a dry run showed it.
//
// The app's own libraries, `brickutils` (the core bricks) and `examples` (example bricks and the
// sample dagboards), are built-in sources: listed with the others, trusted, there from
// the start at the app release's tag, and never removed. Where the app has default sources instead
// (default-sources.ts), they're git sources that a new workspace starts with, at the release tag the
// app names: read-only, trusted, and the workspace's own from then on, so the user may remove them,
// add them back, or take a newer release once they've reviewed it. Removing a source first lists the
// workspace's dagboards that use it, which keep the commits they pin unless the user removes those too.
//
// The app's backend-worker calls the methods and the monoserver serves them, over the postMessage
// RPC (rpc.ts), as Storage's are (storage.ts): they have no gateway method and no proto, so their
// names are in the `singleuser.` package. A folder crosses the port as its
// FileSystemDirectoryHandle, which postMessage copies, and a drive's folder as its id there.
//
// Both ends are here because backend-worker and the monoserver may share only the contracts.
//
// The declarations are in sources/, one module per area, and re-exported here.

export {
  SOURCES_ADD, SOURCES_ADD_DEFAULTS, SOURCES_APPLY_ENVIRONMENT, SOURCES_APPLY_LIBRARY_UPDATE, SOURCES_APPLY_UPDATE, SOURCES_CHECK_ENVIRONMENT, SOURCES_CHECK_LIBRARY_UPDATE,
  SOURCES_COMMIT_GIT_BRICK, SOURCES_COPY_DAGBOARD, SOURCES_ENVIRONMENT, SOURCES_GIT_VERSIONS, SOURCES_LIBRARY_NOTE, SOURCES_LIST, SOURCES_LOCK_HISTORY,
  SOURCES_NEEDED_LIBRARIES, SOURCES_PINNED_COMMIT, SOURCES_PREVIEW, SOURCES_PUBLISH_GIT_BRANCH, SOURCES_REMOVE, SOURCES_REVIEW_GIT_VERSION,
  SOURCES_REVIEW_UPDATE, SOURCES_ROLL_BACK_LOCK, SOURCES_TRUST_GIT_VERSION, SOURCES_UPDATE, SOURCES_USAGE,
} from './sources/methods.ts';
export {
  BUILT_IN_SOURCE, CROSS_SOURCE, NOT_A_WORKSPACE, READ_ONLY_SOURCE, SOURCES_ERROR_DOMAIN, UNKNOWN_SOURCE, UNTRUSTED_SOURCE,
} from './sources/errors.ts';
export {
  BROWSER_BUCKET, BROWSER_NAMESPACE, SOURCE_KINDS, type AddableSourceKind, type BuiltInSource, type ListSourcesRequest, type ListSourcesResponse,
  type MissingDefaultSource, type Source, type SourceAccess, type SourceKind, type SourceRepo, type SourceSample, type SourceStatus,
  type SourceTokenAsk,
} from './sources/source.ts';
export {
  DEFAULT_SOURCES_FORMAT, defaultSourcesLibraries, parseDefaultSources, type DefaultSourceEntry, type DefaultSourcePin, type DefaultSourcesFile,
} from './sources/default-sources.ts';
export type {
  AddSourceRequest, RemoveSourceRequest, SourceDagboard, SourcePreview, SourceUsage, SourceUsageRequest, UpdateSourceRequest,
} from './sources/manage.ts';
export type {
  ApplyEnvironmentRequest, CheckEnvironmentRequest, DagboardCheck, EnvironmentCheck, EnvironmentDifference, EnvironmentNeed,
  EnvironmentStatus, PackageFix,
} from './sources/environment.ts';
export { compareEnvironmentReleases } from './repo-layout/environment.ts';
export type { CopiedFile, CopyDagboardRequest, CopyDagboardResponse, PinnedBrick } from './sources/copy.ts';
export type {
  ApplyUpdateRequest, OutOfSyncDagboard, ReviewUpdateRequest, SourceFileChange, SourceUpdateReview,
} from './sources/updates.ts';
export {
  compareLibraryVersions, libraryTagVersion, parseLibraryVersion, type LibraryNote, type LibraryNoteRequest, type LibraryVersion,
} from './sources/default-library.ts';
export {
  parseVersionTag, type GitBrickVersion, type GitTag, type GitVersionReview, type GitVersions, type GitVersionsRequest,
  type ReviewGitVersionRequest, type TrustGitVersionRequest, type VersionTag,
} from './sources/git-versions.ts';
export type {
  ApplyLibraryUpdateRequest, CheckLibraryUpdateRequest, LibraryDagboardCheck, LibraryUpdateCheck, LibraryUpdateResult, LibraryVersionChoice,
} from './sources/library-updates.ts';
export type {
  LibraryRollback, LockedLibraryVersion, LockHistory, LockRollback, LockVersion, RollBackLockRequest,
} from './sources/lock-history.ts';
export type {
  CommitGitBrickRequest, CommitGitBrickResponse, NeededLibraries, NeededLibrary, PinnedCommit, PinnedCommitRequest, PublishGitBranchRequest,
  PublishGitBranchResponse,
} from './sources/git-commits.ts';
export {
  MAX_LOCAL_NAME, isLocalName, isPublishedNamespace, localNameFor, localNameProblem, publishedNamespace,
} from './sources/namespaces.ts';
export { gitReference, isCommit, publishedReference, sourceBrickId, sourceOfBrick, type GitReference } from './sources/references.ts';
export {
  isStoredLibraryBrick, LIBRARY_PREFIX, libraryBrickForms, storedLibraryBrick, storedLibraryBrickId, storedLibraryPrefix, type Libraries,
  type LibraryBrickForms, type LibraryBrickRef,
} from './sources/library-bricks.ts';
