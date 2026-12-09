// The ports through which shared code reaches the backend, one per concern, each declared in
// its module in ports/ and re-exported here. Studio provides them over the API gateway
// (backend-http), and the single-user app over postMessage to its monoserver (backend-worker).
// Backend (ports/backend.ts) gathers them as an edition provides them.
//
// Values are the gateway's JSON, typed by @microquant/contracts: by the subsets of the enterprise
// protos that both editions serve where a message is enterprise. A call that fails rejects as the
// gateway does: with a `Response` whose JSON body is a `google.rpc.Status`, and whose `error` field
// holds the status too (errors.ts). A stream throws the status of an error part way through. An
// aborted call rejects with the signal's reason.

export type { ApplicationDependency, RuntimeCatalog, RuntimeDescriptor, RuntimeEnvironmentId } from './ports/runtimes.ts';
export type { DagboardRef, DagboardRepository } from './ports/dagboards.ts';
export type { DagCompute } from './ports/compute.ts';
export type { FunctionCatalog, UnsavedCode } from './ports/functions.ts';
export type { SettingsRepository } from './ports/settings.ts';
export type { AiCall, AiCalls, AiSource, Assistant, AssistantKey, AssistantKeyStatus, AssistantKeyUpdate, SavedChats } from './ports/assistant.ts';
export type { AssistantCredits, AssistantPackCredits } from './ports/credits.ts';
export type { BundleImportOptions, Bundles, Sandbox } from './ports/bundles.ts';
export type { Sources } from './ports/sources.ts';
export type { WorkspaceSources } from './ports/workspace-sources.ts';
export type { Snapshots } from './ports/snapshots.ts';
export type { GitAccess, GitHost, HostSignIn, HostTokenStatus, HostTokenUpdate, HostTokens, RepoHost, TokenRepo } from './ports/git-hosts.ts';
export type { CloudDriveId, SourceDrive, WorkspaceDrive, WorkspaceDriveFolder, WorkspaceDriveId } from './ports/drives.ts';
export type {
  DagboardShare, WorkspaceChanges, WorkspaceFolder, WorkspaceLocation, WorkspaceRepo, WorkspaceStorage, WorkspaceStorageStatus,
  WorkspaceSyncChange, WorkspaceSyncFirst, WorkspaceSyncReview, WorkspaceSyncUndo,
} from './ports/storage.ts';
export type {
  CodeImport, CodeImportCheck, CodeImportEstimate, CodeImportFile, CodeImportLimits, CodeImportOperation, CodeImportRepoRequest, CodeImportReport,
  CodeImportRequest, CodeImportResult, CodeImportSaved, CodeImportSource, CodeImportSpend, CodeImportStep,
} from './ports/code-import.ts';
export type {
  CodeReview, CodeReviewBrick, CodeReviewConcern, CodeReviewFile, CodeReviewRequest, CodeReviewResult, CodeReviewUpdate, CodeScan,
  CodeScanFile, CodeScanFinding, CodeScanRule,
} from './ports/code-review.ts';
export type { AllowedPublishers, ListedPackageSource, PackageSources, Widgets } from './ports/widgets.ts';
export type { Backend } from './ports/backend.ts';
