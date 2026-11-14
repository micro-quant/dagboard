// The Sources methods over the sources of bricks and dagboards side by side, for the port
// router. They're the single-user edition's own, `singleuser.Sources/<Method>`, with no gateway
// method or proto (@microquant/contracts/sources). Its Environment methods offer the update of the
// workspace's release of the managed Python environment, and take it once the user confirms, and
// its LibraryUpdate methods check a git library's update across the workspace and apply it, and
// its lock methods list the lock's history and prepare a rollback to one of its states.

import { HOST_TOKEN_METADATA, hostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  SOURCE_KINDS, SOURCES_ADD, SOURCES_ADD_DEFAULTS, SOURCES_APPLY_ENVIRONMENT, SOURCES_APPLY_LIBRARY_UPDATE, SOURCES_APPLY_UPDATE, SOURCES_CHECK_ENVIRONMENT,
  SOURCES_CHECK_LIBRARY_UPDATE, SOURCES_COMMIT_GIT_BRICK, SOURCES_COPY_DAGBOARD,
  SOURCES_ENVIRONMENT, SOURCES_GIT_VERSIONS, SOURCES_LIBRARY_NOTE, SOURCES_LIST, SOURCES_LOCK_HISTORY, SOURCES_NEEDED_LIBRARIES, SOURCES_PINNED_COMMIT, SOURCES_PUBLISH_GIT_BRANCH,
  SOURCES_PREVIEW, SOURCES_REMOVE, SOURCES_REVIEW_GIT_VERSION, SOURCES_REVIEW_UPDATE, SOURCES_ROLL_BACK_LOCK, SOURCES_TRUST_GIT_VERSION, SOURCES_UPDATE, SOURCES_USAGE, type AddSourceRequest,
  type EnvironmentStatus, type ListSourcesResponse, type SourceAccess,
} from '@microquant/contracts/sources';
import type { DriveFolderRef, StorageFolderHandle } from '@microquant/contracts/storage';
import type { PortMethods } from '../bundles/service.ts';
import type { WorkspaceEnvironment } from '../environments/workspace.ts';
import type { LibraryUpdates } from './library-updates.ts';
import type { Sources } from './sources.ts';

export class SourcesService {
  private readonly sources: Sources;
  private readonly environment?: WorkspaceEnvironment;
  private readonly libraries?: LibraryUpdates;

  /**
   * `environment` and `libraries` are the workspace's: a draft's and a sandbox's have neither, so
   * they offer no update.
   */
  constructor(sources: Sources, environment?: WorkspaceEnvironment, libraries?: LibraryUpdates) {
    this.sources = sources;
    this.environment = environment;
    this.libraries = libraries;
  }

  private async list(): Promise<ListSourcesResponse> {
    const missing = await this.sources.missingDefaults();
    return { sources: await this.sources.list(), kinds: this.sources.kinds(), ...(missing.length > 0 && { missingDefaults: missing }) };
  }

  methods(): PortMethods {
    return {
      [SOURCES_LIST]: () => this.list(),
      [SOURCES_ADD_DEFAULTS]: async () => {
        await this.sources.addDefaults();
        return this.list();
      },
      [SOURCES_ADD]: (body) => this.sources.add(addRequest(body)),
      [SOURCES_PREVIEW]: (body) => this.sources.preview(addRequest(body)),
      [SOURCES_UPDATE]: (body) => {
        const { namespace, name, title, access } = fields(body, 'UpdateSourceRequest');
        return this.sources.update({
          namespace: text(namespace, 'namespace'), ...optional({ name: optionalText(name, 'name'), title: optionalText(title, 'title') }),
          ...(access !== undefined && { access: accessOf(access) }),
        });
      },
      [SOURCES_REMOVE]: async (body) => {
        const { namespace, removePinned } = fields(body, 'RemoveSourceRequest');
        await this.sources.remove(text(namespace, 'namespace'), { removePinned: flag(removePinned, 'removePinned') });
        return {};
      },
      [SOURCES_USAGE]: (body) => this.sources.usage(text(fields(body, 'SourceUsageRequest').namespace, 'namespace')),
      // A copy into the workspace is aligned on its libraries' versions where the workspace updates them
      [SOURCES_COPY_DAGBOARD]: (body, { signal }) => {
        const { from, id, to, move, dryRun, trust, align } = fields(body, 'CopyDagboardRequest');
        const libraries = this.libraries;
        return this.sources.copyDagboard({
          from: text(from, 'from'), id: text(id, 'id'), to: text(to, 'to'), move: flag(move, 'move'), dryRun: flag(dryRun, 'dryRun'),
          trust: flag(trust, 'trust'), align: flag(align, 'align'),
        }, libraries && ((object, saved) => libraries.align(object, { saved }, signal)));
      },
      [SOURCES_REVIEW_UPDATE]: (body) => this.sources.reviewUpdate(text(fields(body, 'ReviewUpdateRequest').namespace, 'namespace')),
      [SOURCES_APPLY_UPDATE]: (body) => {
        const { namespace, version } = fields(body, 'ApplyUpdateRequest');
        return this.sources.applyUpdate({ namespace: text(namespace, 'namespace'), version: text(version, 'version') });
      },
      [SOURCES_LIBRARY_NOTE]: (body) => {
        const { bucket, id } = fields(body, 'LibraryNoteRequest');
        return this.sources.libraryNote({ bucket: text(bucket, 'bucket'), id: text(id, 'id') });
      },
      [SOURCES_NEEDED_LIBRARIES]: (body) => {
        const { bucket, id } = fields(body, 'LibraryNoteRequest');
        return this.sources.neededLibraries({ bucket: text(bucket, 'bucket'), id: text(id, 'id') });
      },
      [SOURCES_COMMIT_GIT_BRICK]: (body) => {
        const { brick, code, dagboard, message } = fields(body, 'CommitGitBrickRequest');
        if (typeof code !== 'string') {
          throw invalid('code must be a string');
        }
        const said = optionalText(message, 'message');
        return this.sources.commitGitBrick({ brick: text(brick, 'brick'), code, dagboard: text(dagboard, 'dagboard'), ...(said !== undefined && { message: said }) });
      },
      [SOURCES_GIT_VERSIONS]: (body) => this.sources.gitVersions(text(fields(body, 'GitVersionsRequest').repo, 'repo')),
      [SOURCES_REVIEW_GIT_VERSION]: (body) => {
        const { repo, from, to, bricks = [] } = fields(body, 'ReviewGitVersionRequest');
        if (!Array.isArray(bricks) || !bricks.every((path) => typeof path === 'string' && path !== '')) {
          throw invalid("bricks must be the bricks' module paths");
        }
        return this.sources.reviewGitVersion({ repo: text(repo, 'repo'), from: text(from, 'from'), to: text(to, 'to'), bricks });
      },
      [SOURCES_TRUST_GIT_VERSION]: async (body) => {
        const { repo, commit, tag } = fields(body, 'TrustGitVersionRequest');
        const said = optionalText(tag, 'tag');
        await this.sources.trustGitVersion({ repo: text(repo, 'repo'), commit: text(commit, 'commit'), ...(said !== undefined && { tag: said }) });
        return {};
      },
      [SOURCES_PINNED_COMMIT]: (body) => {
        const { repo, commit } = fields(body, 'PinnedCommitRequest');
        return this.sources.pinnedCommit({ repo: text(repo, 'repo'), commit: text(commit, 'commit') });
      },
      // The host's token comes in the call's metadata alone, as PushRepo's does
      [SOURCES_PUBLISH_GIT_BRANCH]: (body, { metadata }) => {
        const { brick, to, dryRun } = fields(body, 'PublishGitBranchRequest');
        const { host, path } = (to ?? {}) as { host?: unknown; path?: unknown };
        const repo = typeof host === 'string' && typeof path === 'string' ? hostedRepo(`https://${host}/${path}`) : undefined;
        if (repo === undefined || repo.host !== host || repo.path !== path) {
          throw invalid('to must be a repo on GitHub or GitLab: its host, and its path there');
        }
        const dry = flag(dryRun, 'dryRun');
        const token = metadata[HOST_TOKEN_METADATA]?.trim();
        if (!dry && !token) {
          throw new RpcError(Code.UNAUTHENTICATED, `Paste your token for ${repo.host} first: the app pushes with it.`);
        }
        return this.sources.publishGitBranch({ brick: text(brick, 'brick'), to: repo, ...(dry && { dryRun: true }) }, dry ? undefined : token);
      },
      [SOURCES_ENVIRONMENT]: (): Promise<EnvironmentStatus> => this.environment?.status() ?? Promise.resolve({ needs: [] }),
      // The check stops with the call's signal
      [SOURCES_CHECK_ENVIRONMENT]: (body, { signal }) => this.updatable().check(text(fields(body, 'CheckEnvironmentRequest').release, 'release'), signal),
      [SOURCES_APPLY_ENVIRONMENT]: (body) => this.updatable().apply(text(fields(body, 'ApplyEnvironmentRequest').release, 'release')),
      // The check stops with the call's signal
      [SOURCES_CHECK_LIBRARY_UPDATE]: (body, { signal }) => {
        const { repo, to, except, forks } = fields(body, 'CheckLibraryUpdateRequest');
        if (except !== undefined && (!Array.isArray(except) || !except.every((id) => typeof id === 'string'))) {
          throw invalid("except must be the dagboards' ids");
        }
        return this.libraryUpdates().check({ repo: text(repo, 'repo'), to: text(to, 'to'), ...(except !== undefined && { except }), ...forksOf(forks) }, signal);
      },
      [SOURCES_APPLY_LIBRARY_UPDATE]: (body) => {
        const { repo, to, dagboards, forks } = fields(body, 'ApplyLibraryUpdateRequest');
        if (!Array.isArray(dagboards) || !dagboards.every((id) => typeof id === 'string' && id !== '')) {
          throw invalid("dagboards must be the dagboards' ids");
        }
        return this.libraryUpdates().apply({ repo: text(repo, 'repo'), to: text(to, 'to'), dagboards, ...forksOf(forks) });
      },
      [SOURCES_LOCK_HISTORY]: () => this.libraryUpdates().lock.history(),
      [SOURCES_ROLL_BACK_LOCK]: (body) => this.libraryUpdates().lock.rollBack(text(fields(body, 'RollBackLockRequest').version, 'version')),
    };
  }

  private libraryUpdates(): LibraryUpdates {
    if (this.libraries === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, "This workspace's libraries can't be updated here");
    }
    return this.libraries;
  }

  private updatable(): WorkspaceEnvironment {
    if (this.environment === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, "This workspace's Python environment can't be updated here");
    }
    return this.environment;
  }
}

// An AddSourceRequest, checked for its fields' types: the driver checks what they hold
function addRequest(body: unknown): AddSourceRequest {
  const { kind, folder, drive, repo, ref, name, title, access, acceptDifferences } = fields(body, 'AddSourceRequest');
  if (typeof kind !== 'string' || !SOURCE_KINDS.includes(kind as AddSourceRequest['kind']) || kind === 'browser') {
    throw invalid(`kind must be one of ${SOURCE_KINDS.filter((k) => k !== 'browser').join(', ')}`);
  }
  if (folder !== undefined && (typeof folder !== 'object' || folder === null || (folder as { kind?: unknown }).kind !== 'directory')) {
    throw invalid("folder must be the handle of the folder the user chose");
  }
  if (drive !== undefined && !isDriveFolder(drive)) {
    throw invalid("drive must be a drive's folder: its drive, id and name");
  }
  return {
    kind: kind as AddSourceRequest['kind'],
    ...(folder !== undefined && { folder: folder as StorageFolderHandle }),
    ...(drive !== undefined && { drive: { drive: drive.drive, id: drive.id, name: drive.name } }),
    ...optional({ repo: optionalText(repo, 'repo'), ref: optionalText(ref, 'ref'), name: optionalText(name, 'name'), title: optionalText(title, 'title') }),
    ...(access !== undefined && { access: accessOf(access) }),
    ...(flag(acceptDifferences, 'acceptDifferences') && { acceptDifferences: true }),
  };
}

// Its types: the driver checks that the drive is one the app offers
function isDriveFolder(value: unknown): value is DriveFolderRef {
  const { drive, id, name } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return typeof drive === 'string' && typeof id === 'string' && typeof name === 'string';
}

function fields(body: unknown, message: string): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid(`a ${message} must be a JSON object`);
  }
  return body as Record<string, unknown>;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') {
    throw invalid(`${field} must be a non-empty string`);
  }
  return value;
}

const optionalText = (value: unknown, field: string): string | undefined => (value === undefined ? undefined : text(value, field));

function flag(value: unknown, field: string): boolean {
  if (value !== undefined && typeof value !== 'boolean') {
    throw invalid(`${field} must be true or false`);
  }
  return value === true;
}

function accessOf(value: unknown): SourceAccess {
  if (value !== 'read-only' && value !== 'read-write') {
    throw invalid('access must be read-only or read-write');
  }
  return value;
}

// The fields that have a value
const optional = <T extends Record<string, string | undefined>>(values: T): Partial<Record<keyof T, string>> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Partial<Record<keyof T, string>>;

const invalid = (text: string): RpcError => new RpcError(Code.INVALID_ARGUMENT, text);

// A library update's `forks`, the user's own commits it moves from too, where it names any
function forksOf(value: unknown): { forks?: string[] } {
  if (value === undefined) {
    return {};
  }
  if (!Array.isArray(value) || !value.every((commit) => typeof commit === 'string')) {
    throw invalid("forks must be the commits' full shas");
  }
  return { forks: value };
}
