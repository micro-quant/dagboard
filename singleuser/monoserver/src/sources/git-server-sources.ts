// Git sources on a git server the user names by its URL, such as Gitea, Forgejo or `git
// http-backend`, read over git's smart HTTP protocol with the repo's own token, else the server's,
// or none (store/repo/server.ts), and kept in the workspace's git objects as a host's repo is. The
// server's client calls a server only once the user named it, so adding or opening such a source
// names it first. A server's URL isn't the same for everyone, as `localhost` shows, so its source isn't
// published: it has a local name, as a folder's has, and no dagboard pins its commits. It opens
// read-only, as a folder named by its URL, and its review lists no commit messages, since the
// protocol compares none without the history. Its record's details are
// `{"server": {"host": "<the server's origin>", "path": "<the repo's URL path>"}, "ref", "commit"}`.

import type { SourceRead } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { gitServer, type GitServer } from '@microquant/contracts/storage';
import { isCommit } from '@microquant/contracts/sources';
import { unzip, zip } from '../bundles/files.ts';
import type { GitTree } from '../bundles/git-hosts.ts';
import { isObject } from '../json.ts';
import { appLibraries, changes, openBundle, outOfSync, requiresOf, type BundledSourceOptions } from './bundled.ts';
import type { LocatedSource, SourceConnection, SourceRecord } from './driver.ts';
import { otherFiles, type GitObjects, type PickFiles } from './git-objects.ts';
import { isRefusal, TokenNeeded } from './git-tokens.ts';
import { packageFiles, workspaceFields, workspaceRead } from './git-workspace.ts';
import { rDescriptionPaths } from './workspace-files.ts';

/** The git servers a source may be on, as Repos reaches them. */
export interface GitServers {
  /** Lets the server's client call it, since the user named it. */
  name(host: GitServer): void;
  server(host: GitServer): { tree(path: string, ref?: string): Promise<GitTree> };
  /** Whether the window gave a token for the server that it didn't refuse, or, with `path`, one that the calls to that repo send: its own, or else the server's. */
  signedIn(host: GitServer, path?: string): boolean;
}

/** A repo on a git server by its URL: the server's origin, and the repo's path there. */
export interface ServerRepo {
  host: GitServer;
  path: string;
}

/** Where a source on a git server is, as its record's details keep it. */
interface ServerSourceAt {
  server: ServerRepo;
  ref: string;
  commit: string;
}

/** What a driver of git sources gives the sources on git servers. */
export interface ServerSourcesOptions {
  /** The git servers' clients, or none, when the app reads no source on a server. */
  servers?: GitServers;
  bundled: BundledSourceOptions;
  now: () => Date;
}

/** A repo on a git server that a URL names, such as https://git.example.com/ada/dagboards.git. */
export function serverRepo(url: string): ServerRepo | undefined {
  const host = gitServer(url);
  if (host === undefined) {
    return undefined;
  }
  const path = new URL(url.trim()).pathname.replace(/^\/+|\/+$/g, '');
  return /^[\w.~-]+(\/[\w.~-]+)*$/.test(path) && !path.split('/').some((part) => part === '.' || part === '..') ? { host, path } : undefined;
}

/** A repo on a git server's name, its URL. */
export const serverName = ({ host, path }: ServerRepo): string => `${host}/${path}`;

/** Where a source on a git server is, from its record, or undefined for a source on GitHub or GitLab. */
export function serverDetails(record: SourceRecord): ServerSourceAt | undefined {
  const { server, ref, commit } = record.details ?? {};
  if (server === undefined) {
    return undefined;
  }
  const repo = isObject(server) && typeof server.host === 'string' && typeof server.path === 'string' ? serverRepo(`${server.host}/${server.path}`) : undefined;
  if (repo === undefined || !isObject(server) || repo.host !== server.host || typeof ref !== 'string' || typeof commit !== 'string' || !isCommit(commit)) {
    throw new Error(`the app's record of ${record.title} doesn't say which repo and commit it is: remove it, and add it again`);
  }
  return { server: repo, ref, commit };
}

/** A repo on a git server, at its ref, or its default branch, which the user names here. */
export async function locateOnServer(
  { servers }: ServerSourcesOptions, server: ServerRepo, ref: string | undefined, objects: () => GitObjects,
): Promise<LocatedSource> {
  servers!.name(server.host);
  const { tree, read } = await workspaceRead(serverName(server), () => readServer(servers, objects(), server, ref, undefined, rDescriptionPaths));
  return {
    ...(await workspaceFields(read)), title: server.path.replace(/\.git$/, ''), location: `${serverName(server)} at ${tree.ref}`, writable: false,
    details: { server: { host: server.host, path: server.path }, ref: tree.ref, commit: tree.commit },
  };
}

/**
 * What the app reads of a repo on a git server at `ref`, from the git objects for a commit they
 * keep, else the server, with the commits since `since`, which the server lists none of, and the
 * files `also` picks, as GitObjects.fetch() reads them.
 */
async function readServer(
  servers: GitServers | undefined, objects: GitObjects, server: ServerRepo, ref: string | undefined, since?: string, also?: PickFiles,
): Promise<{ tree: Pick<GitTree, 'ref' | 'commit'>; read: Omit<SourceRead, 'origin'> & { also?: Map<string, Uint8Array> } }> {
  if (ref !== undefined && isCommit(ref) && since === undefined) {
    const kept = await objects.files(ref);
    if (kept !== undefined && (also === undefined || also((await objects.paths(ref)) ?? []).length === 0)) {
      return { tree: { ref, commit: ref }, read: { bundle: zip(kept.files), skipped: kept.skipped, ...(also !== undefined && { also: new Map() }) } };
    }
  }
  if (servers === undefined) {
    throw new RpcError(Code.FAILED_PRECONDITION, `This app can't read ${serverName(server)}, a repo on a git server`);
  }
  const given = servers.signedIn(server.host, server.path);
  try {
    const tree = await servers.server(server.host).tree(server.path, ref);
    return { tree, read: { ...(await objects.read(serverName(server), tree, since)), ...(also !== undefined && { also: await otherFiles(tree, also) }) } };
  } catch (error) {
    // The server asks for a token, or refused the one given, which its client forgets: the window
    // offers the server's token field
    if (isRefusal(error)) {
      throw new TokenNeeded(server, given
        ? `${server.host} refused your token: it may be wrong or expired. Give a new one to read ${serverName(server)}`
        : `${server.host} asks for a token to read ${serverName(server)}: give your token for it`, given);
    }
    throw error;
  }
}

/** A source on a git server, at its pinned commit, which names the server, since the user added it. */
export async function openOnServer(
  { servers, bundled, now }: ServerSourcesOptions, { server, ref, commit }: ServerSourceAt, objectsOf: () => GitObjects,
): Promise<SourceConnection> {
  servers?.name(server.host);
  const objects = objectsOf();
  const { read } = await readServer(servers, objects, server, commit);
  const lastRead = now().toISOString();
  const files = unzip(read.bundle);
  const { store, hosts, samples, close } = await openBundle(read.bundle, bundled, packageFiles(files));
  const requires = requiresOf(files);
  // The token the last read of the server asked for, as a review's, which the source asks for until
  // the window gives one, since the server's client forgets a token the server refused
  let asked: TokenNeeded | undefined;
  return {
    store, origin: { kind: 'folder', name: serverName(server) }, hosts, samples, ...(requires !== undefined && { requires }),
    status: async () => {
      const askToken = asked !== undefined && !servers?.signedIn(server.host, server.path)
        ? { host: server.host, to: 'read' as const, ...(asked.refused && { refused: true as const }) }
        : undefined;
      return { writable: false, lastRead, version: commit, ...(askToken !== undefined && { askToken }) };
    },
    review: async () => {
      const { tree, read: newest } = await readServer(servers, objects, server, ref, commit).then((read) => {
        asked = undefined;
        return read;
      }, (error: unknown) => {
        if (error instanceof TokenNeeded) {
          asked = error;
        }
        throw error;
      });
      if (tree.commit === commit) {
        return { from: commit, to: commit, commits: [], files: [], skipped: newest.skipped };
      }
      const [before, after] = [unzip(read.bundle), unzip(newest.bundle)];
      return {
        from: commit, to: tree.commit, commits: newest.commits ?? [], files: changes(before, after), skipped: newest.skipped,
        outOfSync: await outOfSync(before, after, appLibraries(bundled)),
      };
    },
    close,
  };
}
