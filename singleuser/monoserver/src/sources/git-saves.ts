// The saves into a git source the user may push to: the repo's branch, on GitHub or
// GitLab, which the user's token for its host may push to, as mayPush() asks the host, again on
// each read, and takes its word for ACCESS_FOR. The source stays at a commit, as a read-only one
// does. A save is written down first: the store's files, as the library's repo has them, are
// compared with what they were at the source's commit, and the files that changed are committed on
// top of it in the workspace's git objects, so a push that fails loses nothing, and the source
// opens at that commit after a reload. Then the commit is pushed to the branch, and the source
// moves to the commit the host made of it. The saves of a second (BATCH) make one commit.
//
// The saves not pushed yet are one commit on top of the repo's commit they start on, its `base`,
// which the record keeps beside the commit until the push. A push that fails says why in the
// source's status, keeps the commit, and is tried again on the next save, or the next read of the
// status. A branch with others' commits refuses the push: their commits come as an update to
// review, as they do for a read-only source, and applying it puts the saves on top of it, so they
// are pushed then (`rebase`). The user's saves win over the update's changes to the same files.

import type { JsonObject } from '@bufbuild/protobuf';
import type { HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { publishedNamespace } from '@microquant/contracts/sources';
import { mayPush, type GitHostsOptions } from '../bundles/git-hosts.ts';
import { pushBranch } from '../bundles/git-push.ts';
import { IGNORED } from '../bundles/repo.ts';
import { sameBytes } from '../bytes.ts';
import { messageOf } from '../errors.ts';
import type { ObjectStore } from '../store/object-store.ts';
import { LOCAL_AUTHOR } from './git-format.ts';
import { isRefusal } from './git-tokens.ts';
import { GitObjects } from './git-objects.ts';

/** How long the app takes the host's word on whether the user may push to a source's branch. */
export const ACCESS_FOR = 30_000;

/** How long the saves wait for the next one, so that those of a second make one commit. */
const BATCH = 1_000;

/** Where a git source is, and the commits it's at, as its record's details keep them. */
export interface GitSourceAt {
  repo: HostedRepo;
  /** The branch its saves are pushed to, as the user added the source at it. */
  ref: string;
  /** The commit it's at: the repo's, or the user's saves on top of `base`, until they're pushed. */
  commit: string;
  /** The repo's commit the saves not pushed yet start on, or with `rebase`, those saves. */
  base?: string;
  /** The saves not pushed yet that an update left behind, which go on top of `commit` as the source opens. */
  rebase?: string;
  /** Whether the repo is private, which its record says. */
  hidden: boolean;
}

/** The details a record keeps of a git source at `at`. */
export const detailsOf = ({ repo, ref, commit, base, rebase, hidden }: GitSourceAt): JsonObject => ({
  repo: { host: repo.host, path: repo.path }, ref, commit, ...(base !== undefined && { base }), ...(rebase !== undefined && { rebase }),
  ...(hidden && { private: true }),
});

/** Whether the user may push to a repo's branch, as its host said in the last ACCESS_FOR. */
export class PushRights {
  private readonly git?: GitHostsOptions;
  private readonly clock: () => number;
  private readonly rights = new Map<string, { at: number; may: Promise<boolean> }>();

  constructor(git: GitHostsOptions | undefined, clock: () => number) {
    this.git = git;
    this.clock = clock;
  }

  /** Whether `token` may push to `ref` of `repo`. Rejects as mayPush() does, which the next call asks the host again for. */
  may(repo: HostedRepo, ref: string, token: string | undefined): Promise<boolean> {
    const key = `${repo.host}/${repo.path.toLowerCase()}#${ref}#${token ?? ''}`;
    const kept = this.rights.get(key);
    if (kept !== undefined && this.clock() - kept.at < ACCESS_FOR) {
      return kept.may;
    }
    const may = mayPush(repo, ref, this.git, token);
    this.rights.set(key, { at: this.clock(), may });
    may.catch(() => this.rights.delete(key));
    return may;
  }
}

interface GitSavesOptions {
  at: GitSourceAt;
  /** The source's library, whose repo layout its files are written in. */
  library: string;
  /** The workspace's git objects, which keep the saves' commits. */
  objects: GitObjects;
  /** The source's store, whose changes are saves. */
  store: ObjectStore;
  /** The store's files as the library's repo has them, by path. */
  repoFiles(library: string): Promise<Map<string, Uint8Array>>;
  /** The user's token for the repo's host, which pushes. */
  token(): string | undefined;
  /** Whether the app may write to the source now, as its access was last found: only then is a change of its store a save. */
  writable(): boolean;
  /** Says where the source is now, as each save and push moves it. */
  moved(at: GitSourceAt): void;
  git?: GitHostsOptions;
  /** How long the saves wait for the next one. Default: BATCH. */
  batch?: number;
}

/** A git source's saves, which commit and push what changes in its store, while it's open. */
export class GitSaves {
  private at: GitSourceAt;
  private readonly options: GitSavesOptions;
  // The store's files at the source's commit, and its saves since, as the last save found them
  private baseline?: Map<string, Uint8Array>;
  private timer?: ReturnType<typeof setTimeout>;
  // The saves and pushes, one at a time
  private queue: Promise<unknown> = Promise.resolve();
  private failed?: string;
  // Whether the last push waited for a token the window hadn't given
  private tokenless = false;
  // The token the host refused the last push with, as a wrong or expired one, held in memory alone
  // to tell when the window gives another
  private refusedWith?: string;
  private readonly unwatch: () => void;

  constructor(options: GitSavesOptions) {
    this.options = options;
    this.at = options.at;
    this.unwatch = options.store.onCommit(() => this.schedule());
  }

  /** Where the source is now. */
  get where(): GitSourceAt {
    return this.at;
  }

  /** Starts: the store's files at the source's commit, which the saves are compared with, and the push of the saves not pushed yet. */
  async start(): Promise<void> {
    this.baseline = await this.options.repoFiles(this.options.library);
    void this.pushPending();
  }

  /**
   * Why the last push failed, until one goes through: none once the window gives the token the push
   * waited for, since the push is tried again with it then.
   */
  get error(): string | undefined {
    const token = this.options.token();
    const replaced = this.refusedWith !== undefined && token !== undefined && token !== this.refusedWith;
    return (this.tokenless && token !== undefined) || replaced ? undefined : this.failed;
  }

  /** Whether the host refused the last push's token, as a wrong or expired one, and the window gives no other yet. */
  get refused(): boolean {
    return this.refusedWith !== undefined && this.options.token() === this.refusedWith;
  }

  /** Whether saves wait for a push that needs the user's token for the repo's host, which the window hasn't given. */
  get needsToken(): boolean {
    return this.at.base !== undefined && this.options.token() === undefined;
  }

  /** Whether saves are waiting for a push, which this tries again, as each read of the status does. */
  retry(): void {
    if (this.at.base !== undefined && this.timer === undefined) {
      void this.pushPending();
    }
  }

  /** Waits for the saves made so far to be committed, and pushed where they can be. */
  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
      await this.save();
    }
    await this.queue;
  }

  close(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.unwatch();
  }

  private schedule(): void {
    if (!this.options.writable() || this.baseline === undefined) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.save().catch(() => {});
    }, this.options.batch ?? BATCH);
  }

  // Commits what changed in the store since the last save, on top of the saves not pushed yet, and pushes them
  private save(): Promise<void> {
    return this.serially(async () => {
      const now = await this.options.repoFiles(this.options.library);
      const changed = changes(this.baseline!, now);
      if (changed.size === 0) {
        return;
      }
      const { base, commit } = this.at;
      // The saves not pushed yet and these, as one commit on top of the repo's
      const saved = base === undefined ? changed : new Map([...(await savedFiles(this.options.objects, commit, base)), ...changed]);
      const made = await this.commit(base ?? commit, saved);
      this.baseline = now;
      this.move({ ...this.at, commit: made, base: base ?? commit });
    }).then(() => this.pushPending());
  }

  // Pushes the saves not pushed yet to the branch, and moves the source to the commit the host made of them
  private pushPending(): Promise<void> {
    return this.serially(async () => {
      const { repo, ref, commit, base } = this.at;
      if (base === undefined) {
        return;
      }
      const token = this.options.token();
      if (token === undefined) {
        this.failed = `Your saves aren't pushed to ${ref}: give your ${repo.host} token to push them`;
        this.tokenless = true;
        this.refusedWith = undefined;
        return;
      }
      this.tokenless = false;
      const { objects } = this.options;
      try {
        const sent = [];
        for (const { sha, commit: { tree, local }, files, added } of await savesSince(objects, commit, base)) {
          const changed = new Map<string, { mode: string; bytes: Uint8Array } | null>();
          for (const [path, entry] of files) {
            const bytes = entry === null ? undefined : await objects.blob(entry.sha);
            if (entry !== null && bytes === undefined) {
              throw new RpcError(Code.DATA_LOSS, `The workspace doesn't keep ${path} of your commit ${sha}`);
            }
            changed.set(path, entry === null ? null : { mode: entry.mode, bytes: bytes! });
          }
          sent.push({ message: `${local.message}\n`, time: new Date(local.time), tree, files: changed, added });
        }
        const pushed = await pushBranch(repo, { base, branch: ref, commits: sent, author: LOCAL_AUTHOR, token }, this.options.git);
        await objects.keepPushed(commit, pushed, publishedNamespace(repo));
        this.failed = undefined;
        this.refusedWith = undefined;
        this.move({ ...this.at, commit: pushed, base: undefined });
      } catch (error) {
        this.refusedWith = isRefusal(error) ? token : undefined;
        this.failed = error instanceof RpcError && error.code === Code.FAILED_PRECONDITION && /has commits that aren't/.test(error.message)
          ? `Your saves aren't pushed: ${ref} has new commits. Review its update, which puts your saves on top of them, and they're pushed then.`
          : `Your saves aren't pushed to ${ref}, and are kept to push again: ${messageOf(error)}`;
      }
    });
  }

  private commit(parent: string, files: Map<string, Uint8Array | null>): Promise<string> {
    return commitSaves(this.options.objects, parent, files, this.at.ref);
  }

  private move(at: GitSourceAt): void {
    this.at = at;
    this.options.moved(at);
  }

  private serially<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
}

/**
 * Where a git source is once the saves an update left behind, `at.rebase`, are on top of the
 * update's commit, the source's: a commit of them on top of it, which pushes next, or the commit
 * itself where they change nothing.
 */
export async function rebaseSaves(objects: GitObjects, at: GitSourceAt): Promise<GitSourceAt> {
  const { rebase, base, ...rest } = at;
  if (rebase === undefined || base === undefined) {
    return at;
  }
  const saved = await savedFiles(objects, rebase, base);
  if (saved.size === 0) {
    return rest;
  }
  return { ...rest, commit: await commitSaves(objects, at.commit, saved, at.ref), base: at.commit };
}

// The local commits of the saves from `base` to `commit`, oldest first. A save pushed as the commit
// the app made of it stays a local commit, so the walk stops at `base` rather than at the repo's.
async function savesSince(objects: GitObjects, commit: string, base: string) {
  const { commits } = await objects.localCommits(commit);
  const from = commits.findIndex(({ commit: { local } }) => local.parent === base);
  return from < 0 ? [] : commits.slice(from);
}

// The files the saves on top of `base` change, by path, with null for those they delete
async function savedFiles(objects: GitObjects, commit: string, base: string): Promise<Map<string, Uint8Array | null>> {
  const saved = new Map<string, Uint8Array | null>();
  for (const { files } of await savesSince(objects, commit, base)) {
    for (const [path, entry] of files) {
      const bytes = entry === null ? null : await objects.blob(entry.sha);
      if (bytes === undefined) {
        throw new RpcError(Code.DATA_LOSS, `The workspace doesn't keep ${path} of your saves`);
      }
      saved.set(path, bytes);
    }
  }
  return saved;
}

// A commit of the saves' files on top of `parent`, on the source's branch, which branches() doesn't list
const commitSaves = (objects: GitObjects, parent: string, files: Map<string, Uint8Array | null>, ref: string): Promise<string> =>
  objects.commitFiles(parent, files, { branch: ref, message: messageFor([...files.keys()]), listed: false });

// The files that differ from `before` to `now`, with null for those `now` hasn't, but those git ignores
function changes(before: Map<string, Uint8Array>, now: Map<string, Uint8Array>): Map<string, Uint8Array | null> {
  const changed = new Map<string, Uint8Array | null>();
  for (const [path, bytes] of now) {
    const was = before.get(path);
    if (was === undefined || !sameBytes(was, bytes)) {
      changed.set(path, bytes);
    }
  }
  for (const path of before.keys()) {
    if (!now.has(path)) {
      changed.set(path, null);
    }
  }
  for (const path of changed.keys()) {
    if (IGNORED.some((ignored) => path.startsWith(ignored))) {
      changed.delete(path);
    }
  }
  return changed;
}

// A save's commit message, which names the files it changes, the first three of them
function messageFor(paths: string[]): string {
  const names = [...new Set(paths.map((path) => path.split('/').pop()!))].sort();
  const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
  return `Save ${names.slice(0, 3).join(', ')}${more} from Dagboard.ai`;
}
