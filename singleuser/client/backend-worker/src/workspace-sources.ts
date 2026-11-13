// The sources of bricks and dagboards side by side: the monoserver's singleuser.Sources
// methods, which add a git source on a git server by its URL too, and, where the window has a folder picker, the folder a folder source is added from,
// which the window asks the browser to let the app read and write, as it asks for the workspace's
// folder (workspace-storage.ts). After a reload, the browser asks again before the app may write
// there, which only a click may do: the window asks with the handle the source's listing gave, and
// the monoserver's next sync writes again.

import type { GitHost, WorkspaceSources } from '@microquant/api-core';
import {
  SOURCES_ADD, SOURCES_ADD_DEFAULTS, SOURCES_APPLY_ENVIRONMENT, SOURCES_APPLY_LIBRARY_UPDATE, SOURCES_APPLY_UPDATE, SOURCES_CHECK_ENVIRONMENT, SOURCES_CHECK_LIBRARY_UPDATE, SOURCES_ENVIRONMENT, SOURCES_COMMIT_GIT_BRICK, SOURCES_COPY_DAGBOARD, SOURCES_GIT_VERSIONS, SOURCES_LIBRARY_NOTE, SOURCES_LIST, SOURCES_LOCK_HISTORY,
  SOURCES_NEEDED_LIBRARIES, SOURCES_PINNED_COMMIT, SOURCES_PREVIEW, SOURCES_PUBLISH_GIT_BRANCH, SOURCES_REMOVE, SOURCES_REVIEW_GIT_VERSION, SOURCES_REVIEW_UPDATE, SOURCES_ROLL_BACK_LOCK, SOURCES_TRUST_GIT_VERSION,
  SOURCES_UPDATE, SOURCES_USAGE, type CommitGitBrickResponse, type CopyDagboardResponse, type GitVersionReview, type GitVersions, type GitVersionsRequest,
  type LibraryNote, type LibraryNoteRequest, type LibraryUpdateCheck, type LibraryUpdateResult, type ListSourcesRequest, type LockHistory, type LockRollback, type NeededLibraries, type ListSourcesResponse, type PinnedCommit, type PublishGitBranchResponse, type SourcePreview,
  type RemoveSourceRequest, type ReviewUpdateRequest, type ApplyEnvironmentRequest, type CheckEnvironmentRequest, type EnvironmentCheck, type EnvironmentStatus, type Source, type SourceUpdateReview, type SourceUsage, type SourceUsageRequest,
} from '@microquant/contracts/sources';
import type { Gateway } from './gateway.ts';
import type { FolderPicker, PickedFolder } from './workspace-storage.ts';

// The picker remembers the last folder chosen under this id, apart from the workspace's and an import's
const PICKER_ID = 'microquant-folder-source';

/**
 * The sources, over the monoserver, with the folders `picker` gives, when there's one, and the
 * token that `tokenMetadata` gives for a repo, its own or its host's, which a branch's push alone carries.
 */
export function windowWorkspaceSources(
  gateway: Gateway, picker: FolderPicker | null, tokenMetadata: (host: GitHost, path: string) => Record<string, string> = () => ({}),
): WorkspaceSources {
  return {
    list: () => gateway.call<ListSourcesResponse>(SOURCES_LIST, {} satisfies ListSourcesRequest),
    add: (request) => gateway.call<Source>(SOURCES_ADD, request),
    addDefaults: () => gateway.call<ListSourcesResponse>(SOURCES_ADD_DEFAULTS, {}),
    preview: (request) => gateway.call<SourcePreview>(SOURCES_PREVIEW, request),
    update: (request) => gateway.call<Source>(SOURCES_UPDATE, request),
    remove: async (namespace, { removePinned } = {}) => {
      await gateway.call(SOURCES_REMOVE, { namespace, ...(removePinned === true && { removePinned }) } satisfies RemoveSourceRequest);
    },
    usage: (namespace) => gateway.call<SourceUsage>(SOURCES_USAGE, { namespace } satisfies SourceUsageRequest),
    copyDagboard: (request) => gateway.call<CopyDagboardResponse>(SOURCES_COPY_DAGBOARD, request),
    commitGitBrick: (request) => gateway.call<CommitGitBrickResponse>(SOURCES_COMMIT_GIT_BRICK, request),
    publishGitBranch: (request) =>
      gateway.call<PublishGitBranchResponse>(SOURCES_PUBLISH_GIT_BRANCH, request, request.dryRun === true ? undefined : { metadata: tokenMetadata(request.to.host, request.to.path) }),
    pinnedCommit: ({ repo, commit }) => gateway.call<PinnedCommit | null>(SOURCES_PINNED_COMMIT, { repo, commit }),
    reviewUpdate: (namespace) => gateway.call<SourceUpdateReview>(SOURCES_REVIEW_UPDATE, { namespace } satisfies ReviewUpdateRequest),
    applyUpdate: (request) => gateway.call<Source>(SOURCES_APPLY_UPDATE, request),
    libraryNote: ({ bucket, id }) => gateway.call<LibraryNote | null>(SOURCES_LIBRARY_NOTE, { bucket, id } satisfies LibraryNoteRequest),
    neededLibraries: ({ bucket, id }) => gateway.call<NeededLibraries>(SOURCES_NEEDED_LIBRARIES, { bucket, id } satisfies LibraryNoteRequest),
    gitVersions: (repo) => gateway.call<GitVersions>(SOURCES_GIT_VERSIONS, { repo } satisfies GitVersionsRequest),
    reviewGitVersion: (request) => gateway.call<GitVersionReview>(SOURCES_REVIEW_GIT_VERSION, request),
    trustGitVersion: async (request) => {
      await gateway.call(SOURCES_TRUST_GIT_VERSION, request);
    },
    checkLibraryUpdate: (request) => gateway.call<LibraryUpdateCheck>(SOURCES_CHECK_LIBRARY_UPDATE, request),
    applyLibraryUpdate: (request) => gateway.call<LibraryUpdateResult>(SOURCES_APPLY_LIBRARY_UPDATE, request),
    lockHistory: () => gateway.call<LockHistory>(SOURCES_LOCK_HISTORY, {}),
    rollBackLock: (request) => gateway.call<LockRollback>(SOURCES_ROLL_BACK_LOCK, request),
    environment: () => gateway.call<EnvironmentStatus>(SOURCES_ENVIRONMENT, {}),
    checkEnvironment: (release) => gateway.call<EnvironmentCheck>(SOURCES_CHECK_ENVIRONMENT, { release } satisfies CheckEnvironmentRequest),
    applyEnvironment: (release) => gateway.call<EnvironmentStatus>(SOURCES_APPLY_ENVIRONMENT, { release } satisfies ApplyEnvironmentRequest),
    gitServers: true,
    ...(picker !== null && {
      pickFolder: async () => {
        try {
          return await picker({ id: PICKER_ID, mode: 'readwrite' });
        } catch (err) {
          // The user closed the picker
          if (err instanceof Error && err.name === 'AbortError') {
            return undefined;
          }
          throw err;
        }
      },
      allowFolder: async ({ handle, access }) => {
        // Asked at once, while the click's activation lasts: for reading alone where the source is
        // read-only, since the app never writes there, and the browser may not let it
        const folder = handle as PickedFolder | undefined;
        const mode = access === 'read-only' ? 'read' : 'readwrite';
        return folder?.requestPermission !== undefined && (await folder.requestPermission({ mode })) === 'granted';
      },
    }),
  };
}
