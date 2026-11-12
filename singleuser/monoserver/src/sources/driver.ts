// What a kind of source plugs into the Sources service with: a driver finds a new source
// from the user's request, and opens one the user added as a workspace's store, which holds its
// bricks as FunctionInfo objects by module path, its dagboards and its data files, as the browser
// workspace's store does. So every source reads and writes as the workspace does, with the store's
// drivers under it: a folder's sync, a drive's, or a git repo's files at a
// commit, read into memory.
//
// A source whose code comes from outside the app, as a git repo's does, or a cloud folder someone
// else made, is untrusted: its connections say where the code came from, and run
// its bricks in runtime hosts of their own. A source with versions, as a repo's commits,
// reviews a newer one before the app reads it, and pins the one the user takes. A driver may keep
// what it read in the browser workspace's store, as git sources keep their commits, and
// collects it once no source needs it. A git repo's driver also opens the commits that dagboards
// pin (pinned.ts).

import type { JsonObject } from '@bufbuild/protobuf';
import type { BundleOrigin, HostedRepo } from '@microquant/contracts/bundles';
import type {
  AddableSourceKind, AddSourceRequest, GitVersionReview, GitVersions, SourceAccess, SourceSample, SourceTokenAsk, SourceUpdateReview,
} from '@microquant/contracts/sources';
import type { PackageFile } from '@microquant/contracts/runtime-worker';
import type { ShareCheck, StorageDrive, StorageFolderHandle } from '@microquant/contracts/storage';
import type { RuntimeHosts } from '../hosts/host.ts';
import type { ObjectStore } from '../store/object-store.ts';
import type { PythonDeclarations } from './declarations.ts';
import type { Pin } from './pinned.ts';
import type { LockedEnvironment, RLibraryNeeds } from './workspace-files.ts';

/** The kinds the user adds: every one but the browser's and the app's default sources', which are always there. */
export type AddedKind = AddableSourceKind;

/** A source the user added, as the workspace keeps it. */
export interface SourceRecord {
  /** Its canonical URI when it's published, else its local name. */
  namespace: string;
  kind: AddedKind;
  title: string;
  access: SourceAccess;
  /** Its library, as its `pyproject.toml` names it in `[tool.bricks]`. */
  library: string;
  /**
   * The managed environment's release its libraries require, as its `pyproject.toml` says, or in
   * format 4 the newer of its pyenv.json's and renv.json's, when it was added, or at the version an
   * update applied last. Default: none.
   */
  requiresEnvironment?: string;
  /** Where it is, for the user. */
  location?: string;
  /** When the user added it, in RFC 3339. */
  added: string;
  /** What its driver keeps to open it again, such as a repo's URL and commit. */
  details?: JsonObject;
}

/** A new source, as its driver finds it. */
export interface LocatedSource {
  /** Its library's name, from its `pyproject.toml`, or its settings.json in format 4, which its local name defaults to. */
  library: string;
  /**
   * The workspace format its files are in, where its driver read them: 4 for format 4, which the
   * app reads, and adds read-only, since it doesn't write the format yet. Default: format 3.
   */
  format?: 3 | 4;
  /**
   * The optional packages its library declares in its `pyproject.toml`'s `[tool.bricks]` packages,
   * which Sources refuses off the managed Python environment's allow-list. Default: none.
   */
  packages?: string[];
  /**
   * The managed environment's release its libraries require, in `[tool.bricks]` requires-environment,
   * or in format 4, the newer of pyenv.json's and renv.json's `release`. Default: none.
   */
  requiresEnvironment?: string;
  /**
   * What its files declare of the environment's versions, which Sources checks: the file that
   * declares the release it requires, its floors and its packages (declarations.ts). Default: none,
   * so only `packages` and `requiresEnvironment` are checked.
   */
  declarations?: PythonDeclarations;
  /** The environment its lock says it was made in, which Sources compares with the workspace's. Default: none, without a lock. */
  locked?: LockedEnvironment;
  /** What its R libraries' DESCRIPTIONs require of R, which Sources compares with the app's R environment. Default: none, without R libraries. */
  rLibraries?: RLibraryNeeds[];
  /** Its canonical URI, for a published source, which is then its namespace (publishedNamespace). */
  uri?: string;
  /** Its default title, such as the folder's or repo's name. */
  title: string;
  location?: string;
  /** Whether the app may write there. */
  writable: boolean;
  /** Why the app may not write there, for the user, where it may not. Default: the app may not write to it. */
  readOnly?: string;
  details?: JsonObject;
}

/** What the app last read of an open source. */
export interface ConnectionStatus {
  /** Whether the app may write there now. */
  writable: boolean;
  /**
   * The access the place allows, as this read found it: read-write where the user may
   * change it, else read-only. Undefined where the read can't tell, as for a folder whose permission
   * lapsed after a reload, or a drive the user isn't signed in to, so the source keeps the access it had.
   */
  access?: SourceAccess;
  /** When it last read it, in RFC 3339. */
  lastRead?: string;
  /** The version it read, such as a commit. */
  version?: string;
  /** Why it couldn't read it, until it can again. */
  error?: string;
  /** A cloud folder's drive, while the app can read it only once the user signs in to the drive again. */
  signIn?: StorageDrive;
  /** A git source's host, while the app needs the user's token for it, to push its saves or read the private repo. */
  askToken?: SourceTokenAsk;
  /** A folder's on the device, while the browser asks again before the app may use it, as after a reload. */
  asksAccess?: true;
  /** A read-write git source's branch, which its saves are committed and pushed to. */
  pushesTo?: string;
  /** A local git clone's branch, and the files its HEAD's commit doesn't hold as the folder has them. */
  branch?: string;
  uncommitted?: string[];
  /** A folder's handle, which the window asks for write access again with. */
  handle?: StorageFolderHandle;
}

/** What a source has now beside what its connection reads, file by file, for the user's review. */
export type SourceReview = Omit<SourceUpdateReview, 'namespace'>;

/** A source the app opened. */
export interface SourceConnection {
  /** The source as a workspace's store: its bricks by module path, its dagboards, by title, and its data files. */
  store: ObjectStore;
  /** Where an untrusted source's code came from, such as a repo at a commit, which a copy out of it records, as an import from there does. */
  origin?: BundleOrigin;
  /** The runtime hosts an untrusted source's bricks run in, of its own, which close with it. Default: the app's. */
  hosts?: RuntimeHosts;
  /** The sample dagboards its index lists, for a source read as a bundle (samples.ts). Default: none. */
  samples?: SourceSample[];
  /** The library its bricks are, as its `pyproject.toml` names it, for a git library's commit that a dagboard pins. */
  library?: string;
  /**
   * What its library's `pyproject.toml` requires at the version it reads, for a source with
   * versions: the managed Python environment's release in `[tool.bricks]` requires-environment, if
   * any, which the source's record keeps once an update applies that version. Undefined where the
   * connection can't say.
   */
  requires?: { environment?: string };
  status(): Promise<ConnectionStatus>;
  /** What the source has now beside what this connection reads, for a kind whose sources have versions. Rejects as reading the source does. */
  review?(): Promise<SourceReview>;
  /**
   * Where its dagboard titled `dagboard` lives, for Share's link, as the workspace's storage
   * answers for its own: a folder's, a git repo's at the commit pushed, or a drive's folder.
   * None for a kind whose place a link can't name.
   */
  share?(dagboard: string): Promise<ShareCheck>;
  /** Lets go of the source, and of its store and hosts. */
  close(): void;
}

/** What an open source tells Sources of itself. */
export interface SourceEvents {
  /**
   * Its record's details changed, as a git source's commit moves with each save: Sources
   * keeps them, and the connection that said so stays open, at them.
   */
  moved(details: JsonObject): void;
}

export interface SourceDriver {
  readonly kind: AddedKind;
  /**
   * Whether its sources' code comes from outside the app, as a git repo's does, rather than from
   * the user: for all of them, or for those whose records it says. Default: false.
   */
  readonly untrusted?: boolean | ((record: SourceRecord) => boolean);
  /**
   * The source a request to add one names, or a rejection: INVALID_ARGUMENT for one that isn't
   * valid, NOT_FOUND for one that isn't there, and FAILED_PRECONDITION, with NOT_A_WORKSPACE, for a
   * place that isn't a dagboard workspace (workspace-files.ts). `workspace` is the browser
   * workspace's store, which the driver may keep what it read in. A dry run, for a preview, keeps
   * nothing that only the source added needs, such as a folder's device store, so its details
   * may lack what opens it.
   */
  locate(request: AddSourceRequest, workspace?: ObjectStore, options?: { dryRun?: boolean }): Promise<LocatedSource>;
  /**
   * Opens a source the user added, which tells `events` what changes of it. It rejects when the
   * source can't be read now, and the source then lists with the error.
   */
  open(record: SourceRecord, workspace?: ObjectStore, events?: SourceEvents): Promise<SourceConnection>;
  /**
   * The details that open a source at `version`, which a review answered, for a kind whose
   * sources have versions, or undefined for a source of the kind that has none. INVALID_ARGUMENT
   * for one that can't be a version of it.
   */
  pin?(record: SourceRecord, version: string): JsonObject | undefined;
  /**
   * Opens a git library's commit that a dagboard pins, from what the workspace keeps of it, or its
   * host when it keeps nothing, untrusted and with hosts of its own, as a source of the kind opens.
   * Rejects as reading it does.
   */
  openPinned?(pin: Pin, workspace?: ObjectStore): Promise<SourceConnection>;
  /**
   * The same driver, whose sources and pinned commits open in the hosts `hosts` gives instead, for
   * a draft whose bricks run on other hosts, as an environment update's check runs the release it
   * checks. A kind whose sources run in the workspace's hosts has none.
   */
  onHosts?(hosts: (packages?: readonly PackageFile[]) => { hosts: RuntimeHosts; close(): void }): SourceDriver;
  /**
   * Commits a brick's new code on top of a pinned commit the workspace keeps, on a local branch,
   * and answers the commit and its branch. Rejects with NOT_FOUND for a commit the
   * workspace doesn't keep, or a brick the commit hasn't.
   */
  commitPinned?(
    pin: Pin, change: { path: string; code: string; dagboard: string; message?: string }, workspace?: ObjectStore,
  ): Promise<{ commit: string; branch: string }>;
  /**
   * A git library's version tags, and its default branch's head, as its host has them now,
   * with the base of each of `local`, its commits only the workspace has, that it knows.
   * `repo` is its namespace. Rejects as reading it does: RESOURCE_EXHAUSTED once the host's
   * requests without an account are used up.
   */
  versions?(repo: string, local?: string[], workspace?: ObjectStore): Promise<GitVersions>;
  /**
   * What commit `to` of a git library changes from `from`, file by file, with `bricks`' metadata at
   * both, as the repo keeps it, for the user to review: `to` is then kept in the workspace for an
   * hour, untrusted. For a `from` of the user's, what `to` changes from its base, and the
   * user's changes it leaves out, and FAILED_PRECONDITION for one, `local`, whose base it doesn't
   * know. Rejects as reading it does.
   */
  reviewVersion?(repo: string, from: string, to: string, bricks: string[], workspace?: ObjectStore, local?: boolean): Promise<GitVersionReview>;
  /**
   * The user's commits that a pinned commit is the last of, back to the repo's commit they start
   * on, and with a token, pushes them to a repo of the user's and answers the commit pushed.
   * Rejects with NOT_FOUND for a commit the workspace doesn't keep, and FAILED_PRECONDITION for a
   * push of one of the repo's own.
   */
  publishPinned?(
    pin: Pin, push: { to: HostedRepo; token?: string }, workspace?: ObjectStore,
  ): Promise<{ base: string; branch?: string; messages: string[]; pushed?: string }>;
  /** Drops what the driver keeps in the browser workspace's store that none of `records`, its kind's sources, nor a pin there, needs. */
  collect?(records: SourceRecord[], workspace: ObjectStore): Promise<void>;
  /** Deletes what this browser keeps of a source the user removed outside the workspace's store, such as its folder's working copy. */
  forget?(record: SourceRecord): Promise<void>;
}
