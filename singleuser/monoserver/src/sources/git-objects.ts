// The workspace's git objects: the code of git libraries as git keeps
// it, blobs by their SHA-1, trees and commits, in the browser workspace's store, filled through the
// hosts' REST APIs (git-hosts.ts), since a browser can't `git clone` without a proxy. A commit's
// tree is kept whole, each file, folder and submodule by the SHA-1 the host lists it with, and so
// are the blobs of what the app reads of it (read-source.ts), the library's helpers included, so a
// brick's imports of its own library work. A blob that two commits share is kept once, and read
// from here rather than from the host again. Each blob is checked against its SHA-1 as it's kept,
// and each tree against the host's listing, so what the store holds is what git names it by:
//
//   google.protobuf.BytesValue <sha>   a blob's bytes
//   git/tree/<sha>                     {"entries": [{"mode", "name", "sha"}]}, in git's order, as a google.protobuf.Struct
//   git/commit/<sha>                   {"repo": "<host>/<path>", or a git server's repo's URL, "tree", "read": "<RFC 3339>", "skipped": [<the data files left out>], "local"?, "packed"?}
//   git/branch/<repo>/<name>           {"repo", "name", "base", "head"}: a local branch
//
// The user changes a library's brick as a local commit: the library's whole tree with the
// brick's file changed, so its helpers and imports stay as they were, named by the SHA-1 git would
// name it by, with `local`, {"parent", "branch", "message", "time"}. It's on a local branch, named
// after the library and the dagboard it was edited in, which starts on the repo's commit, its `base`,
// and moves its `head` with each commit. Once the user publishes the branch to a repo of theirs, the
// commit pushed is kept too, with the local one's tree, when the host named it by another SHA-1.
//
// A commit is kept while something needs it, such as a git source at it (git.ts), and for an hour
// after it was read, as a review's is until the user applies it, and each local branch keeps its
// base, its head and the commits between them; collect() drops the rest, with the trees and blobs that only they reach. A bundle
// carries the commits its dagboards pin as a pack of their trees and those blobs (git-pack.ts), which
// unpack() checks again before keeping them, and so does a folder the workspace is kept in.
// For a local commit, the pack carries each of the user's commits back to the repo's, as the commit
// objects git names them by, so unpack() keeps the chain they publish, checked.
//
// A pack carries no commit object for a repo's own commit, since a host's REST API doesn't give
// one, so nothing in it ties the commit's SHA-1 to the tree the bundle gives it. Such a commit is
// kept `packed`: the dagboards that pin it read it from here as it came, which the user
// trusted with the bundle, and anything else, such as a git source added at it, reads its host's
// tree, which replaces the bundle's when they differ, and drops the mark when they don't.
//
// The parts live beside this module: the store's records of them and their reading (git-store.ts),
// the walks and changes of their trees (git-trees.ts), the reads of a commit from here or its host
// (git-reads.ts), the user's local commits (git-local-commits.ts), a bundle's pack of them
// (git-bundle-pack.ts), and what collect() drops (git-collect.ts). GitObjects is what the rest of
// the app uses of them.

import type { HostedRepo, SourceRead } from '@microquant/contracts/bundles';
import type { PackedCommit } from '@microquant/contracts/repo-layout';
import type { GitHostsOptions, GitTree, ListedTree } from '../bundles/git-hosts.ts';
import type { ObjectStore } from '../store/object-store.ts';
import { packCommits, unpackCommits, type PinnedPackCommit } from './git-bundle-pack.ts';
import { collect } from './git-collect.ts';
import { commitFiles, keepPushed, localCommits, type ChangedCommit } from './git-local-commits.ts';
import { fetchPicked, fetchSource, keptFiles, keptPaths, readListing, type PickedRead, type PickFiles, type PickRead } from './git-reads.ts';
import { GitStore, type KeptCommit, type LocalBranch } from './git-store.ts';

export { BLOB_TYPE, GIT_TYPE } from './git-store.ts';
export { otherFiles, type PickedRead, type PickFiles, type PickRead } from './git-reads.ts';

interface GitObjectsOptions {
  /** The git hosts' fetch and API roots. Default: the global fetch, and the hosts' own APIs. */
  git?: GitHostsOptions;
  /** The clock for when a commit is read. */
  now?: () => Date;
}

export class GitObjects {
  private readonly workspace: GitStore;
  private readonly git: GitHostsOptions;

  /** @param store the browser workspace's store, which keeps the objects */
  constructor(store: ObjectStore, { git = {}, now = () => new Date() }: GitObjectsOptions = {}) {
    this.workspace = new GitStore(store, now);
    this.git = git;
  }

  /**
   * What the app reads of a repo at `ref`, or its default branch, as SourceReader reads it, with
   * the commit's tree and those files' blobs kept here. A commit kept already, named by its full
   * sha, is read from here alone, and another's blobs that are kept are never read from the host.
   * With `since`, it has the messages of the commits since, and with `token`, the user's for the
   * host, it reads a private repo. Rejects as SourceReader.read() does, and with
   * UNAVAILABLE when the host's files or trees aren't those its listing names. A commit a bundle's
   * pack gave is read from the host, unless `packed`, as for the dagboards that pin it. With
   * `also`, which picks, of the paths in the commit's tree, files that the app doesn't read as the
   * source's, it answers those too, by path, read from the host and kept nowhere (otherFiles).
   */
  fetch(
    repo: HostedRepo, ref?: string, since?: string, token?: string, options: { packed?: boolean; also?: PickFiles } = {},
  ): Promise<SourceRead & { also?: Map<string, Uint8Array> }> {
    return fetchSource(this.workspace, this.git, repo, ref, since, token, options);
  }

  /**
   * The files of a repo's commit at `ref` that `pick` picks, from here where a picked read kept
   * them, and else from its host, with `token` for a private repo, from the listing the app's
   * build made, `listed`, where it's of `ref`, kept here with the commit and its trees
   * (fetchPicked). Rejects as fetch() does.
   */
  fetchPicked(repo: HostedRepo, ref: string, pick: PickRead, token?: string, listed?: ListedTree): Promise<PickedRead> {
    return fetchPicked(this.workspace, this.git, repo, ref, pick, token, listed);
  }

  /** The paths of the files in a commit kept here, or undefined when it isn't kept. */
  paths(sha: string): Promise<string[] | undefined> {
    return keptPaths(this.workspace, sha);
  }

  /**
   * What the app reads of `tree`, another reader's listing of a commit of `repo`, a repo's name,
   * such as a git server's, kept here as fetch() keeps a host's, without its origin. Its
   * errors name the repo `name`. A commit kept with another tree than the listing's, or that a
   * bundle's pack gave, is kept again from the listing.
   */
  read(repo: string, tree: GitTree, since?: string, name = repo): Promise<Omit<SourceRead, 'origin'>> {
    return readListing(this.workspace, repo, tree, since, name);
  }

  /** A commit kept here, or undefined when none is. */
  commit(sha: string): Promise<KeptCommit | undefined> {
    return this.workspace.commit(sha);
  }

  /** The local branches, by repo and name. */
  branches(): Promise<LocalBranch[]> {
    return this.workspace.branches();
  }

  /**
   * Commits `changes`, files by path, on top of `parent`, a commit kept here, on the local branch
   * `branch` of its repo, which starts on `parent` unless it's there, and answers the commit: the
   * parent's tree with those files changed or added, and those that are null deleted. With `listed`
   * false, as for a git source's saves, the branch is the commit's alone, and branches()
   * doesn't list it. Rejects with NOT_FOUND for a parent not kept here.
   */
  commitFiles(
    parent: string, changes: ReadonlyMap<string, Uint8Array | null>, options: { branch: string; message: string; listed?: boolean },
  ): Promise<string> {
    return commitFiles(this.workspace, parent, changes, options);
  }

  /**
   * The user's commits that `sha` is the last of: each local commit kept here back to the
   * repo's commit they start on, `base`, oldest first, with the files each changes from the one
   * before, and the local branch they're on, or none for a commit of the repo's own. Rejects with
   * NOT_FOUND for a commit not kept here, or one of them that isn't.
   */
  localCommits(sha: string): Promise<{ base: string; branch?: string; commits: ChangedCommit[] }> {
    return localCommits(this.workspace, sha);
  }

  /**
   * Keeps `pushed`, the commit a host made of the local commit `local`, with its tree, as
   * read from `repo`, a repo of the user's, `<host>/<path>`, unless it's the same commit.
   */
  keepPushed(local: string, pushed: string, repo: string): Promise<void> {
    return keepPushed(this.workspace, local, pushed, repo);
  }

  /**
   * The files the app reads of a commit kept here, by path, with the data files left out, or
   * undefined when it isn't kept, or a blob it needs isn't, or a bundle's pack gave it, unless
   * `packed`, as for a dagboard that pins it.
   */
  files(sha: string, options: { packed?: boolean } = {}): Promise<{ files: Map<string, Uint8Array>; skipped: string[] } | undefined> {
    return keptFiles(this.workspace, sha, options);
  }

  /** A blob's bytes, or undefined when it isn't kept. */
  blob(sha: string): Promise<Uint8Array | undefined> {
    return this.workspace.blob(sha);
  }

  /**
   * Drops the commits that aren't in `keep` and were read over an hour ago, and the trees and
   * blobs that no other commit reaches.
   */
  collect(keep: Iterable<string>): Promise<void> {
    return collect(this.workspace, keep);
  }

  /**
   * A pack of the git objects of these commits, for a bundle: each one's trees, and the blobs kept
   * of them, in SHA-1 order, and each commit's tree, by commit. A commit not kept here is left out.
   * For a local commit, it carries the user's commits back to the repo's too, as git's commit
   * objects, with the trees and blobs of each, and the repo's commit's, and names the local
   * branch and that base.
   */
  pack(commits: Iterable<string>): Promise<{ pack: Uint8Array; packed: Map<string, PackedCommit> }> {
    return packCommits(this.workspace, commits);
  }

  /**
   * The files the app reads of each commit a bundle pins, by commit, from its pack, with the data
   * files it doesn't carry, as files() answers for a commit kept here. Each object is named by the
   * SHA-1 of what it holds, so each tree and file is the one its commit's tree names. With `keep`,
   * it keeps them here too, read now. Throws INVALID_ARGUMENT, naming `where`, for a pack that
   * isn't one, or that misses a commit's tree, a folder, or a file of its code. With `refused`, a
   * commit it can't read is left out instead, and `refused` says why, by commit. For a
   * local commit with its branch and base, it keeps the user's commits back to the base from the
   * pack's commit objects, each named by the SHA-1 of its tree, parent, time and message, so the
   * user can publish them, and the local branch, unless the workspace has it.
   */
  unpack(
    pack: Uint8Array, pins: readonly PinnedPackCommit[], where: string, options: { keep?: boolean; refused?: Map<string, string> } = {},
  ): Promise<Map<string, { files: Map<string, Uint8Array>; skipped: string[] }>> {
    return unpackCommits(this.workspace, pack, pins, where, options);
  }
}
