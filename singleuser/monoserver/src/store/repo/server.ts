// A repo on a git server the user names by its URL, such as Gitea, Forgejo or `git
// http-backend`, as the workspace is kept in one: git's own smart HTTP protocol (version 0, which
// every such server speaks), called from the browser with the user's own token for the server, or
// none, where the server asks for none. The server must allow the app's origin (CORS), which a
// failed fetch says, since the browser doesn't say more.
//
// A sync reads the refs the server advertises, and only when the branch moved, the commit's
// snapshot: one fetch of the commit with a depth of 1, whose pack holds its trees and blobs, which
// this keeps for the repo until the next snapshot, so a blob the sync reads is one it already has.
// A commit builds the trees the changes touch on the head's, and pushes them with their blobs and
// the commit as one pack, which the server takes only while the branch is still at that head, as
// receive-pack checks: ABORTED, as GitHub's, when it moved.
//
// The workspace's forks are refs beside the branch (sources/git-fork-refs.ts): listed from the refs
// the server advertised as the sync read the branch, read with one fetch of their whole history,
// whose copies are all the app's, and moved with one push, each while it's still where the sync read it.
//
// A source on the server reads the same way: a branch's or tag's commit, or the default
// branch's, fetched with a depth of 1, as a tree the workspace's git objects keep (tree()). A
// commit only a full sha names is fetched where the server lets a client ask for one.
//
// A token goes as basic auth's password, which Gitea, Forgejo, GitLab and GitHub take with any
// user name, and `<user>:<password>` as basic auth's own.
//
// The monoserver's worker may call any host, since no CSP can name such a server ahead (the app's
// vite/headers.ts), so this is what keeps it to the servers the user named: each request, before
// it's sent, must be on this server, which the user must have named (`named`), and the browser
// follows no redirect, which could take it, token and pushed pack, to another host.

import { base64Encode } from '@bufbuild/protobuf/wire';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isCommit } from '@microquant/contracts/sources';
import { gitServer, type GitServer, type StorageRepo } from '@microquant/contracts/storage';
import type { GitTree } from '../../bundles/git-hosts.ts';
import { messageOf } from '../../errors.ts';
import { forkRefs } from '../../sources/git-fork-refs.ts';
import { objectSha, type PackObject } from '../../sources/git-pack.ts';
import type { ForkRefs } from '../folder/sync.ts';
import { DriveError, type Fetch } from '../drive/api.ts';
import { moved, type RepoApi, type RepoChanges, type RepoCommit, type RepoHead, type RepoSession } from './api.ts';
import { defaultName, readAdvertised, type Advertised } from './server/advertised.ts';
import { pushedCommit, pushRefsRequest, pushRequest, readPushStatus } from './server/push.ts';
import { fetchRequest, headFiles, historyRequest, readSnapshot, sourceEntries, type Snapshot } from './server/snapshot.ts';
import { emptyTree, writeTree } from './server/write-tree.ts';
import { readServerPack } from './wire.ts';

// The user name a token goes with, which the servers don't check
const TOKEN_USER = 'dagboard';

interface GitServerOptions {
  /** Whether the user named the server, as the workspace's storage or a source: only then is it called. */
  named: (server: GitServer) => boolean;
  /** Default: the global fetch. */
  fetch?: Fetch;
  /** The clock commits are made on, in ms. Default: Date.now. */
  now?: () => number;
}

/** A git server's repos over its smart HTTP protocol, with the session's token, or none. */
export class GitServerRepos implements RepoApi {
  readonly host: GitServer;
  private readonly session: RepoSession;
  private readonly named: (server: GitServer) => boolean;
  private readonly fetch: Fetch;
  private readonly now: () => number;
  // The last snapshot read or pushed of each repo, by its path
  private readonly snapshots = new Map<string, Snapshot>();
  // The refs each repo advertised last, by its path, as a sync's read of its branch found them
  private readonly refs = new Map<string, Map<string, string>>();

  constructor(host: GitServer, session: RepoSession, { named, fetch = (url, init) => globalThis.fetch(url, init), now = Date.now }: GitServerOptions) {
    this.host = host;
    this.session = session;
    this.named = named;
    this.fetch = fetch;
    this.now = now;
  }

  async defaultBranch({ path }: Pick<StorageRepo, 'path'>): Promise<string> {
    const advertised = await this.advertised(path, 'git-upload-pack');
    // Reading the refs receive-pack advertises asks for the right to push, as a push does
    await this.advertised(path, 'git-receive-pack');
    return defaultName(advertised);
  }

  /**
   * The repo's tree at `ref`, a branch, a tag or a commit's full sha, or its default branch, as a
   * source reads it: its files and folders with their SHA-1s, and their bytes, from one
   * fetch of the commit with a depth of 1. NOT_FOUND for a ref the repo hasn't. The protocol
   * compares no commits without their history, so commitsSince() answers none.
   */
  async tree(path: string, ref?: string): Promise<GitTree> {
    const advertised = await this.advertised(path, 'git-upload-pack');
    const name = ref ?? defaultName(advertised);
    const commit = ref !== undefined && isCommit(ref)
      ? ref
      : advertised.peeled.get(`refs/tags/${name}`) ?? advertised.refs.get(`refs/heads/${name}`) ?? advertised.refs.get(`refs/tags/${name}`);
    if (commit === undefined) {
      throw new RpcError(Code.NOT_FOUND, `${this.name(path)} has no branch or tag ${name}`);
    }
    const snapshot = await this.snapshot({ host: this.host, path, branch: name }, commit);
    const { files, entries, bytes } = sourceEntries(snapshot);
    return {
      ref: name, commit, files, entries, tree: snapshot.tree,
      read: async (file, limit) => {
        const blob = bytes.get(file);
        if (blob === undefined) {
          throw new RpcError(Code.NOT_FOUND, `${this.name(path)} has no file ${file} at ${commit}`);
        }
        return limit !== undefined && blob.length > limit ? undefined : blob;
      },
      commitsSince: async () => [],
    };
  }

  async ref(repo: StorageRepo): Promise<string | undefined> {
    const { refs } = await this.advertised(repo.path, 'git-upload-pack');
    const commit = refs.get(`refs/heads/${repo.branch}`);
    if (commit !== undefined) {
      return commit;
    }
    if ([...refs.keys()].some((ref) => ref.startsWith('refs/heads/'))) {
      throw new RpcError(Code.NOT_FOUND, `${this.name(repo.path)} has no branch ${repo.branch} that your token can see`);
    }
    // An empty repo, whose first commit makes the branch
    return undefined;
  }

  async head(repo: StorageRepo, commit: string): Promise<RepoHead> {
    const snapshot = await this.snapshot(repo, commit);
    return { commit, time: snapshot.time, files: headFiles(snapshot) };
  }

  async blob(repo: StorageRepo, sha: string): Promise<Uint8Array> {
    const kept = this.snapshots.get(repo.path)?.blobs.get(sha);
    if (kept !== undefined) {
      return kept;
    }
    // A blob of a snapshot this tab no longer holds: the branch's head's, read again
    const commit = await this.ref(repo);
    const bytes = commit === undefined ? undefined : (await this.snapshot(repo, commit)).blobs.get(sha);
    if (bytes === undefined) {
      throw new DriveError(Code.UNAVAILABLE, `${this.name(repo.path)} has no file ${sha} on its branch ${repo.branch} any more`);
    }
    return bytes;
  }

  async commit(repo: StorageRepo, parent: RepoHead, changes: RepoChanges, message: string): Promise<RepoCommit> {
    const base = parent.commit === undefined ? undefined : await this.snapshot(repo, parent.commit);
    const trees = new Map(base?.trees);
    const blobs = new Map(base?.blobs);
    const objects: PackObject[] = [];
    const tree = await writeTree(base?.tree, changes, { trees, blobs, objects }) ?? (await emptyTree(trees, objects));
    const seconds = Math.floor(this.now() / 1000);
    const made = pushedCommit(tree, parent.commit, seconds, message);
    const commit = await objectSha(made);
    objects.push(made);
    const ref = `refs/heads/${repo.branch}`;
    const body = await pushRequest(ref, parent.commit, commit, objects);
    const answer = await this.call('POST', `${this.url(repo.path)}/git-receive-pack`, repo.path, {
      'Content-Type': 'application/x-git-receive-pack-request', Accept: 'application/x-git-receive-pack-result',
    }, body);
    const { unpackError, refused, ok } = readPushStatus(answer, ref, this.name(repo.path));
    if (unpackError !== undefined) {
      throw new DriveError(Code.UNAVAILABLE, `${this.name(repo.path)} didn't take the commit: ${unpackError}`);
    }
    if (refused !== undefined) {
      // Git's versions word a moved branch differently ("cannot lock ref", and from 2.51 "incorrect
      // old value provided"), so the branch's ref says whether it moved
      if (await this.movedFrom(repo, parent.commit)) {
        throw moved(repo);
      }
      throw new RpcError(Code.PERMISSION_DENIED, `${this.name(repo.path)} refused the commit to ${repo.branch}: ${refused}`);
    }
    if (!ok) {
      throw new DriveError(Code.UNAVAILABLE, `${this.name(repo.path)} didn't say it took the commit to ${repo.branch}`);
    }
    this.snapshots.set(repo.path, { commit, tree, time: seconds * 1000, trees, blobs });
    return { commit, follows: true };
  }

  /**
   * The refs that keep the forks of the workspace kept on the repo's branch, beside it
   * (sources/git-fork-refs.ts): listed from the refs the repo advertised as the sync read its branch,
   * read with one fetch of their whole history, and moved with one push.
   */
  forks(repo: StorageRepo): ForkRefs {
    const prefix = forkRefs(repo.branch);
    return {
      prefix,
      list: async () => {
        const refs = this.refs.get(repo.path) ?? (await this.advertised(repo.path, 'git-upload-pack')).refs;
        return new Map([...refs].flatMap(([ref, commit]) => (ref.startsWith(prefix) && !ref.slice(prefix.length).includes('/') ? [[ref.slice(prefix.length), commit]] : [])));
      },
      read: async (tips) => {
        const { capabilities } = await this.advertised(repo.path, 'git-upload-pack');
        const answer = await this.call('POST', `${this.url(repo.path)}/git-upload-pack`, repo.path, {
          'Content-Type': 'application/x-git-upload-pack-request', Accept: 'application/x-git-upload-pack-result',
        }, historyRequest([...new Set(tips)], capabilities));
        return readServerPack(answer, this.name(repo.path));
      },
      write: async (updates, objects) => {
        const commands = updates.map(({ name, from, to }) => ({ ref: `${prefix}${name}`, ...(from !== undefined && { from }), ...(to !== undefined && { to }) }));
        const answer = await this.call('POST', `${this.url(repo.path)}/git-receive-pack`, repo.path, {
          'Content-Type': 'application/x-git-receive-pack-request', Accept: 'application/x-git-receive-pack-result',
        }, await pushRefsRequest(commands, objects));
        const where = this.name(repo.path);
        const known = this.refs.get(repo.path);
        for (const { ref, from, to } of commands) {
          const { unpackError, refused, ok } = readPushStatus(answer, ref, where);
          if (unpackError !== undefined) {
            throw new RpcError(Code.FAILED_PRECONDITION, `${where} didn't take the forks' commits: ${unpackError}`);
          }
          if (refused !== undefined || !ok) {
            const now = (await this.advertised(repo.path, 'git-upload-pack')).refs.get(ref);
            if (now !== from && now !== to) {
              throw moved(repo);
            }
            throw new RpcError(Code.FAILED_PRECONDITION, `${where} refused the ref ${ref}${refused === undefined ? '' : `: ${refused}`}`);
          }
          if (to === undefined) {
            known?.delete(ref);
          } else {
            known?.set(ref, to);
          }
        }
      },
    };
  }

  // Whether the branch is no longer at `commit`, where a push expected it, or not there while it was
  private async movedFrom(repo: StorageRepo, commit: string | undefined): Promise<boolean> {
    try {
      return (await this.ref(repo)) !== commit;
    } catch (error) {
      return error instanceof RpcError && error.code === Code.NOT_FOUND && commit !== undefined;
    }
  }

  // The commit's snapshot, the one kept while it's that commit's, or else fetched
  private async snapshot(repo: StorageRepo, commit: string): Promise<Snapshot> {
    const kept = this.snapshots.get(repo.path);
    if (kept?.commit === commit) {
      return kept;
    }
    const { capabilities } = await this.advertised(repo.path, 'git-upload-pack');
    const request = fetchRequest(commit, capabilities);
    const answer = await this.call('POST', `${this.url(repo.path)}/git-upload-pack`, repo.path, {
      'Content-Type': 'application/x-git-upload-pack-request', Accept: 'application/x-git-upload-pack-result',
    }, request);
    const objects = await readServerPack(answer, this.name(repo.path));
    const snapshot = readSnapshot(objects, commit, this.name(repo.path));
    this.snapshots.set(repo.path, snapshot);
    return snapshot;
  }

  // The refs and capabilities the repo advertises for the service
  private async advertised(path: string, service: 'git-upload-pack' | 'git-receive-pack'): Promise<Advertised> {
    const bytes = await this.call('GET', `${this.url(path)}/info/refs?service=${service}`, path, { Accept: `application/x-${service}-advertisement` });
    const advertised = readAdvertised(bytes, service, this.name(path));
    if (service === 'git-upload-pack') {
      this.refs.set(path, new Map(advertised.refs));
    }
    return advertised;
  }

  private async call(method: 'GET' | 'POST', url: string, path: string, headers: Record<string, string>, body?: Uint8Array): Promise<Uint8Array> {
    if (!this.named(this.host)) {
      throw new RpcError(Code.PERMISSION_DENIED, `The app reaches only the git servers you name, and ${this.host} isn't one of them`);
    }
    if (gitServer(url) !== this.host) {
      throw new RpcError(Code.PERMISSION_DENIED, `The app reaches only ${this.host} for ${this.name(path)}, not ${url}`);
    }
    const token = this.session.token(path);
    // '' is the session's token for a server that hasn't asked for one
    const auth: Record<string, string> = token === undefined || token === '' ? {} : { Authorization: `Basic ${base64Encode(encoder.encode(token.includes(':') ? token : `${TOKEN_USER}:${token}`))}` };
    let response: Response;
    try {
      response = await this.fetch(url, { method, headers: { ...headers, ...auth }, redirect: 'error', ...(body !== undefined && { body: body as Uint8Array<ArrayBuffer> }) });
    } catch (err) {
      throw new DriveError(Code.UNAVAILABLE, `The app couldn't reach ${this.host}: ${messageOf(err)}. The server must be running, answer at the repo's URL with no redirect, and allow this app's origin (CORS).`);
    }
    if (response.status === 401) {
      if (token !== undefined) {
        this.session.refused(token, path);
      }
      throw new DriveError(Code.UNAUTHENTICATED, `${this.host} refused your token, or asks for one: give a new one to sync`);
    }
    if (response.status === 403) {
      throw new RpcError(Code.PERMISSION_DENIED, `Your token can't write ${this.name(path)}: give it the right to push to this repo`);
    }
    if (response.status === 404) {
      throw new RpcError(Code.NOT_FOUND, `There's no repo ${this.name(path)} that your token can see. Check the repo's URL, and that the token has access to it.`);
    }
    if (!response.ok) {
      throw new DriveError(Code.UNAVAILABLE, `${this.host} answered ${response.status} ${response.statusText} for ${this.name(path)}`.trimEnd());
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  private url(path: string): string {
    return `${this.host}/${path}`;
  }

  private name(path: string): string {
    return `${this.host}/${path}`;
  }
}

const encoder = new TextEncoder();
