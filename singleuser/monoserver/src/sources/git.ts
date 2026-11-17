// Git sources: a repo on GitHub or GitLab, read at a pinned commit through the
// hosts' own APIs, as ReadSource reads one (read-source.ts, git-hosts.ts), and imported into a
// workspace's store of its own, in memory, as a sandbox's is. The commit is kept in the
// browser workspace's git objects (git-objects.ts), so the source opens again without
// asking the host, until no source is at it. Its namespace is its canonical URI (publishedNamespace).
//
// A repo on GitHub or GitLab is read-write at a branch the user's token for its host may push to,
// as the host says when the source is added and again on each read: each save commits on
// top of the source's commit, and pushes to the branch (git-saves.ts). It's read-only without a
// token, at a tag or a commit, or where the token may not push.
//
// A private repo is read with the user's own token for its host, which the window gives the
// monoserver (store/repo/repos.ts): the app asks with no token first, and sends the token only once
// the host says it has no public repo of that name. Its record says it's private, so its reads send
// the token from then on (git-tokens.ts). Its pinned commits ride in bundles as a public repo's do.
//
// A repo on a git server the user names by its URL, such as Gitea, Forgejo or `git
// http-backend`, is a git source too, read over git's smart HTTP protocol, and kept in the git
// objects as a host's repo is. Its source isn't published, since a server's URL isn't the same for
// everyone, and it opens read-only, as a folder named by its URL (git-server-sources.ts).
//
// A repo's code came from outside the app, so a git source is untrusted: its bricks run in
// runtime hosts of its own, which also read the metadata of the bricks whose metadata the
// repo doesn't keep in `.dagboard/bricks/`, and close with it. They put the library's package at
// the commit on their import path, so its bricks import its other modules, such as helpers. A review reads the ref's newest
// commit and answers what it changes, file by file, for the user (git-reviews.ts): the app reads it only
// once the user applies it, which pins it, from the commit the review kept. The commits that
// dagboards pin open from the git objects too (pinned.ts), in hosts of their own, and the user's
// changes to their bricks are commits of the user's own (git-brick-edits.ts). Its record's details
// are where it is (git-records.ts, git-server-sources.ts).
//
// The driver's parts are in modules beside it: git-locate.ts, adding a source and its checks;
// git-workspace.ts, what a repo's files say of its workspace; git-tokens.ts, when a read sends the
// user's token; git-records.ts, the records and pins; git-server-sources.ts, sources on git servers;
// git-reviews.ts, the reviews of newer commits; and git-brick-edits.ts, the user's changes to
// pinned bricks.

import type { JsonObject } from '@bufbuild/protobuf';
import { hostedRepo, type BundleOrigin, type HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DAGBOARD_TYPE } from '@microquant/contracts/names';
import type { ShareCheck } from '@microquant/contracts/storage';
import {
  parseVersionTag, publishedNamespace, type AddSourceRequest, type GitVersionReview, type GitVersions, type SourceAccess, type SourceTokenAsk,
} from '@microquant/contracts/sources';
import { unzip, zip } from '../bundles/files.ts';
import { readTree, readVersions, type GitHostsOptions, type ListedTree } from '../bundles/git-hosts.ts';
import type { RepoVersions } from '../bundles/git-hosts/trees.ts';
import { layoutOf } from '../bundles/repo.ts';
import { ObjectStore } from '../store/object-store.ts';
import { EmptyDriver, OverlayDriver } from '../store/overlay.ts';
import { changes, openBundle, requiresOf, type BundledSourceOptions } from './bundled.ts';
import type { LocatedSource, SourceConnection, SourceDriver, SourceEvents, SourceRecord, SourceReview } from './driver.ts';
import { commitBrickEdit, publishBrickEdits, type BrickEdit } from './git-brick-edits.ts';
import { gitTarget, hostedLocated } from './git-locate.ts';
import { GitObjects, type PickedRead, type PickRead } from './git-objects.ts';
import { gitOrigin, hostedDetails, pinDetails, repoOf } from './git-records.ts';
import { brickVersion, localBase, reviewOf } from './git-reviews.ts';
import { detailsOf, GitSaves, PushRights, rebaseSaves } from './git-saves.ts';
import { locateOnServer, openOnServer, serverDetails, type GitServers, type ServerSourcesOptions } from './git-server-sources.ts';
import { isRefusal, readWithToken } from './git-tokens.ts';
import { packageFiles, workspaceFields, workspaceRead } from './git-workspace.ts';
import { readPins, type Pin } from './pinned.ts';
import { rDescriptionPaths } from './workspace-files.ts';

export interface GitSourcesOptions extends BundledSourceOptions {
  /** The git hosts' fetch and API roots. Default: the global fetch, and the hosts' own APIs. */
  git?: GitHostsOptions;
  /** The clock for when the app read a source. */
  now?: () => Date;
  /**
   * The user's token for a repo, which the window gave, for its private repos: the repo's own, kept
   * for that source alone, or else the host's. Default: none.
   */
  tokens?: (repo: HostedRepo) => string | undefined;
  /** The git servers' clients, with the tokens the window gave (store/repo/repos.ts). Default: none, and no source on a server. */
  servers?: GitServers;
  /** How long a source's saves wait for the next one, which make one commit. Default: BATCH. */
  saveBatch?: number;
}

export class GitSources implements SourceDriver {
  readonly kind = 'git';
  readonly untrusted = true;
  private readonly bundled: BundledSourceOptions;
  private readonly git?: GitHostsOptions;
  private readonly now: () => Date;
  private readonly tokens: (repo: HostedRepo) => string | undefined;
  private readonly servers?: GitServers;
  private readonly onServers: ServerSourcesOptions;
  private readonly rights: PushRights;
  private readonly saveBatch?: number;
  private readonly options: GitSourcesOptions;
  // Each workspace's git objects, and those of a store of this driver's own, for a call without one
  private readonly objects = new WeakMap<ObjectStore, GitObjects>();
  private own?: ObjectStore;

  constructor(options: GitSourcesOptions) {
    const { git, now = () => new Date(), tokens = () => undefined, servers, saveBatch, ...bundled } = options;
    this.options = options;
    this.bundled = bundled;
    this.git = git;
    this.now = now;
    this.tokens = tokens;
    this.servers = servers;
    this.onServers = { servers, bundled, now };
    this.rights = new PushRights(git, () => this.now().getTime());
    this.saveBatch = saveBatch;
  }

  /** A driver of the same repos and tokens, whose sources and pinned commits open in the hosts `hosts` gives. */
  onHosts(hosts: BundledSourceOptions['hosts']): GitSources {
    return new GitSources({ ...this.options, hosts });
  }

  /**
   * The repo a request names, at its ref, or its default branch: INVALID_ARGUMENT for a URL that
   * isn't a repo's on GitHub or GitLab, or on a git server the app can reach, or a ref that can't
   * be one, FAILED_PRECONDITION, with NOT_A_WORKSPACE, for a repo that isn't a dagboard
   * workspace, and FAILED_PRECONDITION for one of a newer format, and as ReadSource rejects one.
   * The commit read is kept in the workspace's git objects, a dry run's too, until a collect
   * finds no source at it.
   */
  async locate(request: AddSourceRequest, workspace?: ObjectStore): Promise<LocatedSource> {
    const { ref } = request;
    const target = gitTarget(request, this.servers !== undefined);
    if (target.server !== undefined) {
      return locateOnServer(this.onServers, target.server, ref, () => this.objectsOf(workspace));
    }
    const objects = this.objectsOf(workspace);
    const hosted = target.repo;
    const { value: read, token } = await workspaceRead(
      `${hosted.host}/${hosted.path}`, () => this.readable(hosted, undefined, (given) => objects.fetch(hosted, ref, undefined, given, { also: rDescriptionPaths })),
    );
    const { commit, ref: name } = gitOrigin(read);
    const fields = await workspaceFields(read);
    const pushes = this.tokens(hosted);
    const writable = await this.rights.may(hosted, name, pushes).catch(() => false);
    return hostedLocated(fields, { repo: hosted, ref: name, commit, private: token !== undefined, hasToken: pushes !== undefined, writable });
  }

  /**
   * Reads the source at its pinned commit, from the workspace's git objects, or the host when they
   * don't keep it, into a store of its own, with hosts of its own, with the saves an update left
   * behind on top of it, and commits and pushes the saves into it while the user may push to its
   * branch, which tell `events` where the source is then. Rejects as ReadSource and Import do.
   */
  async open(record: SourceRecord, workspace?: ObjectStore, events?: SourceEvents): Promise<SourceConnection> {
    const server = serverDetails(record);
    if (server !== undefined) {
      return openOnServer(this.onServers, server, () => this.objectsOf(workspace));
    }
    const objects = this.objectsOf(workspace);
    const at = await rebaseSaves(objects, hostedDetails(record));
    if (at.rebase !== hostedDetails(record).rebase) {
      events?.moved(detailsOf(at));
    }
    const { repo, ref, commit, hidden } = at;
    // A commit kept is read from the git objects, with no token
    const { value: read } = await this.readable(repo, hidden, (token) => objects.fetch(repo, commit, undefined, token));
    const lastRead = this.now().toISOString();
    const files = unzip(read.bundle);
    const { store, hosts, samples, repoFiles, close } = await openBundle(read.bundle, this.bundled, packageFiles(files));
    const requires = requiresOf(files);
    // The access the host last said the user has, as the record keeps it until then, and read-only
    // at a commit in workspace format 4, which the app reads and doesn't write yet: its saves
    // would write format 3's files beside it
    const format4 = layoutOf(files).format === 4;
    let found: SourceAccess = format4 ? 'read-only' : record.access;
    const saves = new GitSaves({
      at, library: record.library, objects, store, repoFiles, git: this.git, token: () => this.tokens(repo),
      writable: () => found === 'read-write', moved: (moved) => events?.moved(detailsOf(moved)), batch: this.saveBatch,
    });
    try {
      await saves.start();
    } catch (err) {
      saves.close();
      close();
      throw err;
    }
    return {
      store, hosts, samples, ...(requires !== undefined && { requires }),
      get origin(): BundleOrigin {
        return { kind: 'git', repo, ref, commit: saves.where.commit };
      },
      status: async () => {
        // Without the user's token, as after a reload that forgot one kept without Remember, or with
        // one the host refused, the host can't say what the user may do, so the source keeps the
        // access it had, and asks for the token it needs: to push, while it's read-write, or to read
        // its private repo. Its saves wait for the token meanwhile
        const token = this.tokens(repo);
        let refused = false;
        const may = token === undefined ? undefined : await this.rights.may(repo, ref, token).catch((error: unknown) => {
          refused = isRefusal(error);
          return undefined;
        });
        if (may !== undefined) {
          found = may && !format4 ? 'read-write' : 'read-only';
        }
        saves.retry();
        const { error } = saves;
        const asks = found === 'read-write' || saves.needsToken ? 'push' : hidden === true ? 'read' : undefined;
        const askToken: SourceTokenAsk | undefined = asks !== undefined && (token === undefined || refused || saves.refused)
          ? { host: repo.host, to: asks, ...((refused || saves.refused) && { refused: true as const }) }
          : undefined;
        return {
          writable: found === 'read-write', ...(may !== undefined && { access: found }), lastRead, version: saves.where.commit,
          ...(found === 'read-write' && { pushesTo: ref }), ...(error !== undefined && { error }), ...(askToken !== undefined && { askToken }),
        };
      },
      review: async () => {
        // What the repo has beside its commit the saves not pushed yet start on
        const { commit: at, base } = saves.where;
        const from = base ?? at;
        const kept = base === undefined ? undefined : await objects.files(base);
        // The files as the saves left them, whose versions the update keeps
        const saved = base === undefined ? undefined : await objects.files(at);
        return this.review(objects, repo, ref, from, kept === undefined ? read.bundle : zip(kept.files), hidden, saved?.files);
      },
      // The repo's branch the saves are pushed to, at the commit pushed last, once the saves made
      // so far are pushed where they can be. Saves not pushed yet aren't in the repo, so its link
      // waits for them
      share: async (dagboard): Promise<ShareCheck> => {
        await saves.flush().catch(() => {});
        const { commit, base } = saves.where;
        const has = await store.get(DAGBOARD_TYPE, dagboard).then(({ object }) => object !== null, () => false);
        return {
          where: 'repo', repo: { host: repo.host, path: repo.path, branch: ref }, access: 'granted', saved: has && base === undefined, commit: base ?? commit,
        };
      },
      close: () => {
        void saves.flush().catch(() => {}).finally(() => {
          saves.close();
          close();
        });
      },
    };
  }

  /** The details that open the source at another commit. INVALID_ARGUMENT for a version that isn't a commit's full sha. */
  pin(record: SourceRecord, version: string): JsonObject {
    return pinDetails(record, version);
  }

  /**
   * Opens a commit that a dagboard pins, from the workspace's git objects, or the host when they
   * don't keep it, as open() opens a source. Rejects as ReadSource and Import do.
   */
  async openPinned({ repo: namespace, commit, tag }: Pin, workspace?: ObjectStore): Promise<SourceConnection> {
    const repo = hostedRepo(`https://${namespace}`);
    if (repo === undefined) {
      throw new Error(`${namespace} isn't a repo on GitHub or GitLab`);
    }
    const objects = this.objectsOf(workspace);
    // A commit a bundle's pack gave is read as it came, which the user trusted with the bundle
    const { value: read } = await this.readable(repo, undefined, (token) => objects.fetch(repo, commit, undefined, token, { packed: true }));
    const files = unzip(read.bundle);
    const { store, hosts, close } = await openBundle(read.bundle, this.bundled, packageFiles(files));
    const origin: BundleOrigin = { kind: 'git', repo, ref: tag ?? commit, commit };
    const library = layoutOf(files).library.name;
    return { store, origin, hosts, library, status: async () => ({ writable: false, version: commit }), close };
  }

  /**
   * Drops the git objects of the commits no git source is at and no dagboard pins, but those read
   * in the last hour, as a review's.
   */
  async collect(records: SourceRecord[], workspace: ObjectStore): Promise<void> {
    const pinned = (await readPins(workspace)).map(({ pin: { commit } }) => commit);
    // A source's commit, and the saves not pushed yet and the commit they start on
    await this.objectsOf(workspace).collect([...records.flatMap((record) =>
      [record.details?.commit, record.details?.base, record.details?.rebase].filter((commit) => typeof commit === 'string')), ...pinned]);
  }

  /**
   * Commits a brick's new code on top of a pinned commit the workspace keeps: the brick at
   * `path`, a module path, in the library's package, on the local branch the commit is on, or a new
   * one named after the library and the dagboard. Rejects with NOT_FOUND for a commit the workspace
   * doesn't keep, or a brick it hasn't.
   */
  async commitPinned(pin: Pin, edit: BrickEdit, workspace?: ObjectStore): Promise<{ commit: string; branch: string }> {
    return commitBrickEdit(this.objectsOf(workspace), pin, edit);
  }

  /**
   * A git library's version tags, as its host lists them, and its default branch's head,
   * with the base of each of `local`, the user's commits, whose chain the workspace keeps.
   */
  async versions(namespace: string, local: string[] = [], workspace?: ObjectStore): Promise<GitVersions> {
    const repo = repoOf(namespace);
    const { tags, head } = (await this.readable(repo, undefined, (token) => readVersions(repo, this.git, token))).value;
    const objects = this.objectsOf(workspace);
    const bases: Record<string, string> = {};
    for (const commit of local) {
      const base = await localBase(objects, commit);
      if (base !== undefined) {
        bases[commit] = base;
      }
    }
    return { repo: publishedNamespace(repo), tags: tags.filter(({ name }) => parseVersionTag(name) !== undefined), head, ...(local.length > 0 && { bases }) };
  }

  /**
   * What commit `to` changes from `from`, file by file, with the commits between them and `bricks`'
   * metadata at both, as the repo keeps it. For a `from` of the user's, the host
   * compares `to` with its base, and the review has the user's changes from the base, which `to`
   * leaves out, and rejects with FAILED_PRECONDITION for one, `local`, whose chain it doesn't keep.
   * The workspace's git objects keep `to` for an hour, as a review's newest commit, and the app runs
   * none of its code.
   */
  async reviewVersion(namespace: string, from: string, to: string, bricks: string[], workspace?: ObjectStore, local = false): Promise<GitVersionReview> {
    const repo = repoOf(namespace);
    const objects = this.objectsOf(workspace);
    const fetch = async (ref: string, since?: string) =>
      (await this.readable(repo, undefined, (token) => objects.fetch(repo, ref, since, token))).value;
    const at = async (commit: string) => (await objects.files(commit))?.files ?? unzip((await fetch(commit)).bundle);
    const base = await localBase(objects, from);
    if (local && base === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `The workspace doesn't keep the commit your change ${from.slice(0, 7)} starts on, so the host can't compare it with other versions`);
    }
    const since = base ?? from;
    const [before, start] = [await at(from), base === undefined ? undefined : await at(base)];
    const read = to === since ? undefined : await fetch(to, since);
    const after = read !== undefined ? unzip(read.bundle) : (start ?? before);
    return {
      repo: publishedNamespace(repo), from, to, commits: read?.commits ?? [], files: changes(start ?? before, after), skipped: read?.skipped ?? [],
      bricks: await Promise.all(bricks.map((path) => brickVersion(path, before, after))),
      ...(base !== undefined && { local: { base, files: changes(start!, before) } }),
    };
  }

  /**
   * The user's commits that a pinned commit is the last of, back to the repo's commit they
   * start on, and with a token, pushes them to `to`, a repo of the user's on GitHub, on a branch
   * named as their local branch, and keeps the commit pushed. Rejects with NOT_FOUND for a commit
   * the workspace doesn't keep, FAILED_PRECONDITION for one of the repo's own, and as pushBranch() does.
   */
  async publishPinned(
    pin: Pin, target: { to: HostedRepo; token?: string }, workspace?: ObjectStore,
  ): Promise<{ base: string; branch?: string; messages: string[]; pushed?: string }> {
    return publishBrickEdits(this.objectsOf(workspace), this.git, pin, target);
  }

  /**
   * The files of a repo's commit at `ref` that `pick` picks, as the app's default sources read
   * theirs (default/), from the workspace's git objects where a picked read kept them, and else from
   * the host, with the user's token where the token rule says (readWithToken), and whether the token
   * read it. Where `listed`, the listing of a commit the app's build made, is of `ref`, the host's
   * API isn't asked for one (GitObjects.fetchPicked). Rejects as reading the repo does.
   */
  async readPicked(
    repo: HostedRepo, ref: string, hidden: boolean | undefined, pick: PickRead, workspace?: ObjectStore, listed?: ListedTree,
  ): Promise<PickedRead & { private: boolean }> {
    const objects = this.objectsOf(workspace);
    const { value, token } = await this.readable(repo, hidden, (given) => objects.fetchPicked(repo, ref, pick, given, listed));
    return { ...value, private: token !== undefined };
  }

  /** Whether the window gave a token for the repo, its own or its host's. */
  hasToken(repo: HostedRepo): boolean {
    return this.tokens(repo) !== undefined;
  }

  /** A repo's version tags and default branch's head, as its host lists them now, read as readPicked() reads. */
  async repoVersions(repo: HostedRepo, hidden: boolean | undefined): Promise<RepoVersions> {
    return (await this.readable(repo, hidden, (token) => readVersions(repo, this.git, token))).value;
  }

  /** The messages of a repo's commits after `from` up to `to`, oldest first, as its host compares them, read as readPicked() reads. */
  async commitsBetween(repo: HostedRepo, from: string, to: string, hidden: boolean | undefined): Promise<string[]> {
    return (await this.readable(repo, hidden, async (token) => (await readTree(repo, to, this.git, token)).commitsSince(from))).value;
  }

  // The ref's newest commit, kept until the user applies it, and what it changes from what the
  // app read at `from` (reviewOf), read with the user's token where the repo is private, `hidden`
  private async review(
    objects: GitObjects, repo: HostedRepo, ref: string, from: string, bundle: Uint8Array, hidden: boolean, saved?: Map<string, Uint8Array>,
  ): Promise<SourceReview> {
    const { value: read } = await this.readable(repo, hidden, (token) => objects.fetch(repo, ref, from, token));
    return reviewOf(read, from, bundle, this.bundled, saved);
  }

  // `read` of the repo, with the user's token for it only where the token rule says (readWithToken)
  private readable<T>(repo: HostedRepo, hidden: boolean | undefined, read: (token?: string) => Promise<T>): Promise<{ value: T; token?: string }> {
    return readWithToken(repo, hidden, (of) => this.tokens(of), this.git, read);
  }

  private objectsOf(workspace?: ObjectStore): GitObjects {
    const store = workspace ?? (this.own ??= new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false }));
    let objects = this.objects.get(store);
    if (objects === undefined) {
      objects = new GitObjects(store, { ...(this.git !== undefined && { git: this.git }), now: this.now });
      this.objects.set(store, objects);
    }
    return objects;
  }
}
