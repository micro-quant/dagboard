// A branch of a repo on a git host as the folder's sync uses a folder: the File System
// Access API's handles (folder/handles.ts) over the branch's tree, read once a sync, with the
// folders its paths name, so the workspace syncs into a repo as it does into a folder on the device,
// in the same layout, with the working copy in the browser.
//
// The sync's writes and removals wait in the folder until it commits them, as one commit once the
// sync is done, and read back as written meanwhile. A file's time is the one the last sync recorded
// for its blob, or else the time of the commit the sync read, so a sync whose files' blobs are the
// ones it recorded reads no file, and one that changed elsewhere is as new as the commit that
// brought it. A file the repo would refuse, over REPO_FILE_LIMIT, fails as QuotaExceededError, so
// the sync skips it and it stays in the browser alone. Git keeps no empty folders, so a folder the
// sync makes is there until the next sync only, unless it writes a file in it.

import { REPO_FILE_LIMIT, type StorageRepo } from '@microquant/contracts/storage';
import { blobSha } from '../../bundles/git-push.ts';
import { README } from '../../bundles/repo.ts';
import type { SyncedFile } from '../folder/device.ts';
import type { FileHandle, FileState, FolderHandle } from '../folder/handles.ts';
import type { ForkRefs } from '../folder/sync.ts';
import type { RepoApi, RepoChanges, RepoHead, RepoSession } from './api.ts';
import { commitMessage } from './message.ts';

/** What a branch's folder needs beside its repo: what the last syncs recorded, and the clock for the files it writes. */
export interface RepoFolderOptions {
  /** The files as the last syncs left them, with their blobs. */
  known: () => Promise<SyncedFile[]>;
  /** The time a file written now has, in ms. */
  now: () => number;
  /** The largest file the repo takes. Default: REPO_FILE_LIMIT. */
  fileLimit?: number;
  /** The branch's head as a sync of this tab last read or committed it, which a sync reuses while the branch is still there. */
  last?: RepoHead;
  /** Hears the branch's head as a sync read it, or as a commit left it. */
  seen?: (head: RepoHead) => void;
}

// A file in the branch, or written by the sync: its blob, size and time, and its bytes once read or written
interface Entry {
  sha: string;
  size?: number;
  lastModified: number;
  bytes?: Uint8Array;
}

/** The branch `repo.branch` of `repo`, as a folder's handle that reads the branch afresh, named `<host>/<path>`. */
export function repoFolder(api: RepoApi, session: RepoSession, repo: StorageRepo, options: RepoFolderOptions): RepoFolder {
  return new RepoFolder(new Branch(api, session, repo, options), '');
}

// What a branch's handles share: the branch as the sync read it, the files it wrote and removed
// since, and the folders it made
class Branch {
  readonly api: RepoApi;
  readonly session: RepoSession;
  readonly repo: StorageRepo;
  readonly options: RepoFolderOptions;
  head?: RepoHead;
  readonly files = new Map<string, Entry>();
  readonly made = new Set<string>();
  readonly changes = new Map<string, Uint8Array | null>();
  private loaded?: Promise<void>;

  constructor(api: RepoApi, session: RepoSession, repo: StorageRepo, options: RepoFolderOptions) {
    this.api = api;
    this.session = session;
    this.repo = repo;
    this.options = options;
  }

  // The branch's ref, and its tree when it moved since this tab last read it, once, and again after a failure
  ready(): Promise<void> {
    this.loaded ??= (async () => {
      const commit = await this.api.ref(this.repo);
      const { last } = this.options;
      const head = commit === undefined ? { time: 0, files: new Map() } : last?.commit === commit ? last : await this.api.head(this.repo, commit);
      const known = new Map((await this.options.known()).map((file) => [file.path, file]));
      for (const [path, { sha, size }] of head.files) {
        const recorded = known.get(path);
        // GitLab's tree gives no sizes: a blob's size is the one recorded with it, or its bytes'
        const kept = recorded !== undefined && recorded.blob === sha;
        const given = kept ? recorded.size : size;
        this.files.set(path, { sha, ...(given !== undefined && { size: given }), lastModified: kept ? recorded.lastModified : head.time });
      }
      this.head = head;
      this.options.seen?.(head);
    })().catch((err: unknown) => {
      this.loaded = undefined;
      throw err;
    });
    return this.loaded;
  }

  // Whether a folder is there: one that holds a file, or that the sync made
  has(dir: string): boolean {
    if (dir === '' || this.made.has(dir)) {
      return true;
    }
    const prefix = `${dir}/`;
    for (const path of this.files.keys()) {
      if (path.startsWith(prefix)) {
        return true;
      }
    }
    return false;
  }

  // The names in a folder, files and folders apart
  list(dir: string): { files: string[]; folders: string[] } {
    const prefix = dir === '' ? '' : `${dir}/`;
    const files: string[] = [];
    const folders = new Set<string>();
    for (const path of [...this.files.keys(), ...this.made]) {
      if (!path.startsWith(prefix) || path === dir) {
        continue;
      }
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) {
        folders.add(rest.slice(0, slash));
      } else if (this.files.has(path)) {
        files.push(rest);
      } else {
        folders.add(rest);
      }
    }
    return { files, folders: [...folders] };
  }

  async write(path: string, bytes: Uint8Array): Promise<void> {
    this.files.set(path, { sha: await blobSha(bytes), size: bytes.length, lastModified: this.options.now(), bytes });
    this.changes.set(path, bytes);
  }

  remove(path: string): void {
    this.files.delete(path);
    this.changes.set(path, null);
  }

  // What changed since the head the sync read: the files written otherwise than the head has them, and those removed that it has
  async changed(): Promise<RepoChanges> {
    const changed = new Map<string, Uint8Array | null>();
    for (const [path, bytes] of this.changes) {
      const was = this.head?.files.get(path);
      if (bytes === null ? was !== undefined : was?.sha !== (await blobSha(bytes))) {
        changed.set(path, bytes);
      }
    }
    return changed;
  }
}

/** A folder of a branch. The branch's own, at '', also commits what the sync wrote. */
export class RepoFolder implements FolderHandle {
  readonly kind = 'directory' as const;
  private readonly branch: Branch;
  // Its path from the branch's top, '' for the top
  private readonly dir: string;

  constructor(branch: Branch, dir: string) {
    this.branch = branch;
    this.dir = dir;
  }

  get name(): string {
    const { repo } = this.branch;
    return this.dir === '' ? `${repo.host}/${repo.path}` : this.dir.slice(this.dir.lastIndexOf('/') + 1);
  }

  /** The branch's commit as the sync read it, or as its commit left it: none before the sync reads it, or in an empty repo. */
  get head(): string | undefined {
    return this.branch.head?.commit;
  }

  /**
   * The refs that keep the workspace's forks beside the branch, where its host keeps them, or
   * undefined. On a host that takes them only once the repo has a commit, they start the branch of
   * an empty repo with its README first (startBranch).
   */
  get forks(): ForkRefs | undefined {
    const { api, repo } = this.branch;
    const refs = api.forks?.(repo);
    if (refs === undefined || api.refsNeedCommit !== true) {
      return refs;
    }
    return {
      prefix: refs.prefix,
      list: () => refs.list(),
      read: (tips) => refs.read(tips),
      write: (updates, objects) => refs.write(updates, objects),
      startBranch: (readme) => this.startBranch(readme),
    };
  }

  /**
   * Commits `readme` alone as the branch's first commit, where the repo is empty, so the host takes
   * refs beside it: the rest the sync wrote waits for its own commit. Nothing where the branch has a
   * commit. Rejects as the host's commit does.
   */
  async startBranch(readme: Uint8Array): Promise<void> {
    const { branch } = this;
    await branch.ready();
    const head = branch.head!;
    if (head.commit !== undefined) {
      return;
    }
    const { commit, follows } = await branch.api.commit(branch.repo, head, new Map([[README, readme]]), commitMessage([README], []));
    const sha = await blobSha(readme);
    const time = branch.options.now();
    // The README is in the branch as committed, unless the sync wrote another meanwhile, which waits with the rest
    if (!branch.changes.has(README)) {
      branch.files.set(README, { sha, size: readme.length, lastModified: time, bytes: readme });
    }
    branch.head = { commit, time, files: new Map(head.files).set(README, { sha, size: readme.length }) };
    if (follows) {
      branch.options.seen?.(branch.head);
    }
  }

  async *values(): AsyncIterable<FolderHandle | FileHandle> {
    await this.branch.ready();
    const { files, folders } = this.branch.list(this.dir);
    for (const name of folders) {
      yield new RepoFolder(this.branch, this.path(name));
    }
    for (const name of files) {
      yield new RepoFile(this.branch, this.path(name));
    }
  }

  async getDirectoryHandle(name: string, { create = false }: { create?: boolean } = {}): Promise<FolderHandle> {
    checkName(name);
    await this.branch.ready();
    const path = this.path(name);
    if (this.branch.files.has(path)) {
      throw new DOMException(`${name} is a file`, 'TypeMismatchError');
    }
    if (!this.branch.has(path)) {
      if (!create) {
        throw notFound(`${name} isn't there`);
      }
      this.branch.made.add(path);
    }
    return new RepoFolder(this.branch, path);
  }

  async getFileHandle(name: string, { create = false }: { create?: boolean } = {}): Promise<FileHandle> {
    checkName(name);
    await this.branch.ready();
    const path = this.path(name);
    if (!this.branch.files.has(path)) {
      if (this.branch.has(path)) {
        throw new DOMException(`${name} is a folder`, 'TypeMismatchError');
      }
      if (!create) {
        throw notFound(`${name} isn't there`);
      }
    }
    // A new file is there as it's first written
    return new RepoFile(this.branch, path);
  }

  async removeEntry(name: string, { recursive = false }: { recursive?: boolean } = {}): Promise<void> {
    await this.branch.ready();
    const path = this.path(name);
    if (this.branch.files.has(path)) {
      this.branch.remove(path);
      return;
    }
    if (!this.branch.has(path)) {
      throw notFound(`${name} isn't there`);
    }
    const inside = [...this.branch.files.keys()].filter((file) => file.startsWith(`${path}/`));
    if (inside.length > 0 && !recursive) {
      throw new DOMException(`${name} isn't empty`, 'InvalidModificationError');
    }
    inside.forEach((file) => this.branch.remove(file));
    [...this.branch.made].filter((dir) => dir === path || dir.startsWith(`${path}/`)).forEach((dir) => this.branch.made.delete(dir));
  }

  async queryPermission(): Promise<PermissionState> {
    return this.branch.session.token(this.branch.repo.path) === undefined ? 'prompt' : 'granted';
  }

  /**
   * Commits what the sync wrote and removed, as one commit with `message(paths)`, given the paths
   * the commit changes, on top of the head the sync read: nothing when nothing changed. Rejects as
   * the host's commit does, ABORTED when the branch moved meanwhile, and the next sync starts again
   * from the branch as it is then.
   */
  async commit(message: (written: string[], removed: string[]) => string): Promise<string | undefined> {
    const { branch } = this;
    if (branch.head === undefined) {
      return undefined;
    }
    const changes = await branch.changed();
    if (changes.size === 0) {
      return undefined;
    }
    const written = [...changes].filter(([, bytes]) => bytes !== null).map(([path]) => path).sort();
    const removed = [...changes].filter(([, bytes]) => bytes === null).map(([path]) => path).sort();
    const { commit, follows } = await branch.api.commit(branch.repo, branch.head, changes, message(written, removed));
    const files = new Map(branch.head.files);
    for (const [path, bytes] of changes) {
      if (bytes === null) {
        files.delete(path);
      } else {
        const { sha, size } = branch.files.get(path)!;
        files.set(path, { sha, ...(size !== undefined && { size }) });
      }
    }
    branch.changes.clear();
    branch.head = { commit, time: branch.options.now(), files };
    // A commit the host put on top of others made meanwhile holds their files too, which the next sync reads
    if (follows) {
      branch.options.seen?.(branch.head);
    }
    return commit;
  }

  private path(name: string): string {
    return this.dir === '' ? name : `${this.dir}/${name}`;
  }
}

class RepoFile implements FileHandle {
  readonly kind = 'file' as const;
  private readonly branch: Branch;
  private readonly path: string;

  constructor(branch: Branch, path: string) {
    this.branch = branch;
    this.path = path;
  }

  get name(): string {
    return this.path.slice(this.path.lastIndexOf('/') + 1);
  }

  async getFile(): Promise<FileState & { blob: string }> {
    await this.branch.ready();
    const entry = this.branch.files.get(this.path);
    if (entry === undefined) {
      throw notFound(`${this.name} isn't there`);
    }
    const { branch } = this;
    const read = async () => (entry.bytes ??= await branch.api.blob(branch.repo, entry.sha));
    // A blob whose size the host didn't give, and the device has no record of, which the sync reads
    entry.size ??= (await read()).length;
    return {
      lastModified: entry.lastModified,
      size: entry.size,
      blob: entry.sha,
      arrayBuffer: async () => {
        const bytes = await read();
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      },
    };
  }

  // The file is written as the writable closes, as the browser swaps a written copy in
  async createWritable() {
    const chunks: Uint8Array[] = [];
    return {
      write: async (data: Uint8Array) => {
        chunks.push(data.slice());
      },
      close: async () => {
        const size = chunks.reduce((n, chunk) => n + chunk.length, 0);
        const limit = this.branch.options.fileLimit ?? REPO_FILE_LIMIT;
        if (size > limit) {
          throw new DOMException(`${this.name} is over ${limit / 1024 / 1024} MB, more than the repo takes, so it stays in the browser`, 'QuotaExceededError');
        }
        const bytes = new Uint8Array(size);
        chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0);
        await this.branch.ready();
        await this.branch.write(this.path, bytes);
      },
      abort: async () => {},
    };
  }
}

const notFound = (message: string) => new DOMException(message, 'NotFoundError');

// The names the browser's handles refuse
function checkName(name: string): void {
  if (name === '' || name === '.' || name === '..' || /[/\\]/.test(name)) {
    throw new TypeError(`Name is not allowed: ${JSON.stringify(name)}`);
  }
}
