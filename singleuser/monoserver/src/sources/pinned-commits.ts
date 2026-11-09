// The git libraries' commits that dagboards pin, `<repo>@<commit>`, open as sources of their own:
// each opens once, from what the workspace keeps of it, through the git sources' driver, once the
// user trusted its code, and stays open until it's let go of, as when no dagboard pins it any more.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { messageOf } from '../errors.ts';
import type { ObjectStore } from '../store/object-store.ts';
import type { SourceConnection, SourceDriver } from './driver.ts';
import { readTrustedPin } from './pinned.ts';
import type { OpenSource } from './sources.ts';

// What a pinned commit's opening rejects with when the workspace doesn't keep it
const NOT_KEPT = new Error('not kept');

/** Closes a connection once it's open, if it opens. */
export const closeConnection = (connection: Promise<SourceConnection> | undefined): Promise<void> | undefined =>
  connection?.then((c) => c.close(), () => {});

export class PinnedCommits {
  // The commits opened, by `<repo>@<commit>`
  private readonly connections = new Map<string, Promise<SourceConnection>>();
  private readonly workspace: ObjectStore;
  private readonly driver: () => SourceDriver | undefined;

  /**
   * @param workspace the browser workspace's store, which keeps the pins and the commits' files
   * @param driver the git sources' driver, if the app has one
   */
  constructor(workspace: ObjectStore, driver: () => SourceDriver | undefined) {
    this.workspace = workspace;
    this.driver = driver;
  }

  /**
   * A git library's commit the workspace keeps, `<repo>@<commit>`, open, once the user trusted its
   * code, or undefined when the workspace doesn't keep it. Throws FAILED_PRECONDITION, with
   * UNTRUSTED_SOURCE, for one the user hasn't trusted, and UNAVAILABLE, naming it, for one it can't
   * open, such as a repo's commit it hasn't fetched yet from a repo it can't reach.
   */
  async open(repo: string, commit: string): Promise<OpenSource | undefined> {
    const namespace = `${repo}@${commit}`;
    let opening = this.connections.get(namespace);
    if (opening === undefined) {
      const opened = this.connect(repo, commit);
      // A commit the workspace doesn't keep yet, or one that failed, opens again next time
      opening = opened.then((connection) => connection ?? Promise.reject(NOT_KEPT));
      this.connections.set(namespace, opening);
      opening.catch(() => {
        if (this.connections.get(namespace) === opening) {
          this.connections.delete(namespace);
        }
      });
    }
    let connection: SourceConnection;
    try {
      connection = await opening;
    } catch (err) {
      if (err === NOT_KEPT) {
        return undefined;
      }
      // A commit it can't fetch from its repo, which it doesn't keep, names the library's repo and commit
      if (!(err instanceof RpcError) || err.code === Code.UNAVAILABLE) {
        throw new RpcError(Code.UNAVAILABLE, `The app can't read ${namespace} now: ${messageOf(err)}`, err instanceof RpcError ? err.details : []);
      }
      throw err;
    }
    return {
      namespace, browser: false, pinned: true, store: connection.store, untrusted: true,
      ...(connection.origin !== undefined && { origin: connection.origin }), ...(connection.hosts !== undefined && { hosts: connection.hosts }),
      ...(connection.library !== undefined && { library: connection.library }),
    };
  }

  /** The libraries of the commits open or opening now, as their `pyproject.toml`s name them, but for those that fail. */
  async libraries(): Promise<string[]> {
    const libraries: string[] = [];
    for (const opening of this.connections.values()) {
      const library = await opening.then(({ library: name }) => name, () => undefined);
      if (library !== undefined) {
        libraries.push(library);
      }
    }
    return libraries;
  }

  /** Lets go of a commit opened, which opens again as its pin says next time. */
  letGo(repo: string, commit: string): void {
    const connection = this.connections.get(`${repo}@${commit}`);
    this.connections.delete(`${repo}@${commit}`);
    void closeConnection(connection);
  }

  /** Lets go of every commit opened. */
  close(): void {
    for (const connection of this.connections.values()) {
      void closeConnection(connection);
    }
    this.connections.clear();
  }

  private async connect(repo: string, commit: string): Promise<SourceConnection | undefined> {
    const pin = await readTrustedPin(this.workspace, repo, commit);
    if (pin === undefined) {
      return undefined;
    }
    const driver = this.driver();
    if (driver?.openPinned === undefined) {
      throw new RpcError(Code.UNAVAILABLE, `This app can't open ${repo} at ${commit}: it has no git sources`);
    }
    return driver.openPinned(pin, this.workspace);
  }
}
