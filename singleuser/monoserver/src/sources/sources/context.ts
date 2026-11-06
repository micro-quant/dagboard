// What the parts of the sources (sources.ts) share: the options, the records of the sources the user
// added, as this tab knows them, their connections and what those tell, the queue that adds, updates
// and removes one at a time, and the lookups every part makes of a source by its namespace.

import type { JsonObject } from '@bufbuild/protobuf';
import type { BundleOrigin } from '@microquant/contracts/bundles';
import { gitReference } from '@microquant/contracts/dgb';
import { ROOT_ORG } from '@microquant/contracts/names';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  BROWSER_BUCKET, BROWSER_NAMESPACE, libraryBrickForms, sourceOfBrick, type LibraryBrickForms, type SourceAccess,
} from '@microquant/contracts/sources';
import type { RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import type { PythonEnvironment } from '@microquant/pyodide-host/environment';
import { R_ALLOWED, R_BASE, type REnvironment } from '@microquant/webr-host/environment';
import { LIBRARY_RELEASES, type LibraryReleases } from '../../bundles/library-note.ts';
import { messageOf } from '../../errors.ts';
import type { RuntimeHosts } from '../../hosts/host.ts';
import type { ObjectChange, ObjectStore } from '../../store/object-store.ts';
import type { DefaultSources } from '../default.ts';
import type { AddedKind, ConnectionStatus, SourceConnection, SourceDriver, SourceEvents, SourceRecord } from '../driver.ts';
import type { AppEnvironments } from '../environment-differences.ts';
import { closeConnection, PinnedCommits } from '../pinned-commits.ts';
import { readPinOf, savePin } from '../pinned.ts';
import { readRecords, SOURCE_RECORDS, writeRecords } from '../records.ts';
import { browserWorkspace, builtIn, defaultSource, unknownSource, unreadable } from '../refusals.ts';

/** The object type dagboards are stored as. */
export const DAGBOARD = 'mq.dagboard.Dagboard';

/** What the browser workspace is called. */
export const BROWSER_TITLE = 'Workspace';

/** A source open in the app: the browser workspace, or one the user added. */
export interface OpenSource {
  readonly namespace: string;
  /** Whether it's the browser workspace, whose bricks the app names `_private/<name>`. */
  readonly browser: boolean;
  /** Whether it's a git library's commit that dagboards pin, `<repo>@<commit>`, which never changes (pinned.ts). */
  readonly pinned?: true;
  /** The source as a workspace's store, with its own bricks as FunctionInfo objects by name. */
  readonly store: ObjectStore;
  /** Whether its code came from outside the app (SourceDriver.untrusted). */
  readonly untrusted?: true;
  /** Where an untrusted source's code came from, as its connection says. */
  readonly origin?: BundleOrigin;
  /** The runtime hosts its bricks run in, when they're its own. */
  readonly hosts?: RuntimeHosts;
  /** The library its bricks are, as its `pyproject.toml` names it. */
  readonly library?: string;
}

/**
 * What changed in the sources under the tab: the sources themselves, which another tab added,
 * changed or removed, or an object of a source open here, which another tab saved or deleted, or
 * its folder's sync brought in, with the source's namespace.
 */
export type SourcesChange = { sources: true } | (ObjectChange & { namespace: string });

export interface SourcesOptions {
  /** The browser workspace's store, which keeps the sources the user adds too. */
  browser: ObjectStore;
  /** The drivers of the kinds the user may add. Default: none, so the browser workspace is the only source. */
  drivers?: readonly SourceDriver[];
  /**
   * The app's default sources, which every workspace has, listed after those the user added,
   * whose namespaces no source the user adds may take. Default: none, so the app's libraries are
   * its built-in sources alone.
   */
  defaults?: DefaultSources;
  /**
   * The libraries whose bricks the app names by their short ids, `<library>/<module.path>`, as any
   * source's: a dagboard reads with those ids, and is stored with their stored ids,
   * `_root.lib/<library>/<module.path>`, so the stores and the files keep the form they have.
   * Default: the libraries `defaults` hold, or none, so every dagboard reads as it's stored.
   */
  shortLibraries?: readonly string[];
  /**
   * The app's libraries' names: every dagboard may use their bricks, no local source may take their
   * names, and they're the built-in sources.
   */
  libraries: () => string[];
  /** A library's version, as its file says. Default: none. */
  libraryVersion?: (library: string) => string | undefined;
  /** The browser workspace's library, as the user's settings name it. Default: `workspace`. */
  browserLibrary?: () => Promise<string>;
  /** The clock for when a source is added. */
  now?: () => Date;
  /** The app's version of the default library, which a dagboard built with an older one says. Default: none, so none does. */
  appLibrary?: () => string | undefined;
  /** The default library's releases, which that note names the bricks that changed from. Default: those the app ships. */
  libraryReleases?: LibraryReleases;
  /**
   * The managed Python environment, whose allow-list a source's library may declare packages from,
   * or undefined where the runtime's assets have none. Default: none, so none is refused.
   */
  environment?: () => Promise<PythonEnvironment | undefined>;
  /** The release of the managed Python environment the workspace runs on, which a source's is compared with. Default: the environment's. */
  workspaceRelease?: () => Promise<string | undefined>;
  /** The runtimes the app runs bricks in, whose packages a source's lock is compared with. Default: none, so each package it lists is missing. */
  runtimes?: () => readonly RuntimeDescriptor[];
  /**
   * The managed R environment, whose base and allow-list a source's R library may declare packages
   * from. Default: the webR host's, as the app is built with it.
   */
  rEnvironment?: () => Promise<Pick<REnvironment, 'base' | 'packages'>>;
}

/** What the parts of Sources share: the options, the records and connections of the sources the user added, and the lookups of a source. */
export class SourcesContext {
  /** The browser workspace. */
  readonly browser: OpenSource;
  readonly drivers: Map<AddedKind, SourceDriver>;
  readonly defaults?: DefaultSources;
  /** The libraries whose bricks the app names `<library>/<module.path>`. */
  readonly shortLibraries: readonly string[];
  /** The two forms of the ids of those libraries' bricks, or undefined when there are none. */
  readonly libraryIds?: LibraryBrickForms;
  readonly libraries: () => string[];
  readonly libraryVersion: (library: string) => string | undefined;
  readonly browserLibrary: () => Promise<string>;
  readonly now: () => Date;
  readonly appLibrary: () => string | undefined;
  readonly libraryReleases: LibraryReleases;
  // The app's environments, which a source's is compared with before it's added
  readonly environments: AppEnvironments;
  readonly connections = new Map<string, Promise<SourceConnection>>();
  // What those let go of told, which Sources no longer hears
  readonly unheard = new WeakSet<SourceEvents>();
  readonly pinnedCommits: PinnedCommits;
  private records?: Promise<SourceRecord[]>;
  // The records as this tab last read or wrote them, to tell what another tab changed
  private known: SourceRecord[] = [];
  // What each source's connection tells
  private readonly heard = new Map<string, SourceEvents>();
  // Adds, updates and removes, one at a time
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unwatch: () => void;
  private readonly listeners = new Set<(change: SourcesChange) => void>();

  constructor({
    browser, drivers = [], defaults, shortLibraries = defaults?.libraries() ?? [], libraries, libraryVersion = () => undefined, browserLibrary = async () => BROWSER_NAMESPACE, now = () => new Date(),
    appLibrary = () => undefined, libraryReleases = LIBRARY_RELEASES, environment = async () => undefined,
    workspaceRelease = async () => (await environment())?.release, runtimes = () => [],
    rEnvironment = async () => ({ base: [...R_BASE], packages: [...R_ALLOWED] }),
  }: SourcesOptions) {
    this.browser = { namespace: BROWSER_NAMESPACE, browser: true, store: browser };
    this.drivers = new Map(drivers.map((driver) => [driver.kind, driver]));
    this.defaults = defaults;
    this.shortLibraries = [...shortLibraries];
    if (shortLibraries.length > 0) {
      this.libraryIds = libraryBrickForms(shortLibraries);
    }
    this.libraries = libraries;
    this.libraryVersion = libraryVersion;
    this.browserLibrary = browserLibrary;
    this.now = now;
    this.appLibrary = appLibrary;
    this.libraryReleases = libraryReleases;
    this.environments = { environment, workspaceRelease, runtimes, rEnvironment };
    this.pinnedCommits = new PinnedCommits(browser, () => this.drivers.get('git'));
    // Another tab's add or remove is read again at the next call
    this.unwatch = browser.onChange(({ type, id }) => {
      if (type === SOURCE_RECORDS.type && id === SOURCE_RECORDS.id) {
        this.records = undefined;
        this.tell({ sources: true });
      }
    });
  }

  /** Calls `listener` with each change made to the sources elsewhere, as Sources.onChange() says. Returns the unsubscribe. */
  onChange(listener: (change: SourcesChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The namespaces of the sources the user added. */
  async namespaces(): Promise<string[]> {
    return (await this.added()).map(({ namespace }) => namespace);
  }

  /** The names no source the user adds may take: the app's libraries', and its default sources'. */
  reserved(): string[] {
    return [...new Set([...this.libraries(), ...(this.defaults?.names() ?? [])])];
  }

  /** The source a namespace names, open, as Sources.open() says. */
  async open(namespace: string): Promise<OpenSource> {
    if (namespace === BROWSER_NAMESPACE || namespace === BROWSER_BUCKET) {
      return this.browser;
    }
    if (this.defaults?.has(namespace) === true) {
      return this.defaults.open(namespace);
    }
    const records = await this.added();
    return this.opened(records[this.indexOf(records, namespace)]);
  }

  /** The source an object store request's bucket names, as Sources.ofBucket() says. */
  async ofBucket(bucket: string, org = ROOT_ORG): Promise<OpenSource> {
    if (bucket === BROWSER_NAMESPACE || bucket.startsWith('_')) {
      return this.browser;
    }
    if (this.defaults?.has(bucket) === true) {
      return this.defaults.open(bucket);
    }
    if ((await this.namespaces()).includes(bucket)) {
      return this.open(bucket);
    }
    if (org !== ROOT_ORG && org !== '') {
      return this.browser;
    }
    throw unknownSource(bucket);
  }

  /** The source of a brick's id in the app, and the brick's name there, as Sources.ofBrick() says. */
  async ofBrick(functionId: string): Promise<{ source: OpenSource; name: string } | undefined> {
    const git = gitReference(functionId);
    if (git !== undefined) {
      // Both hosts read a repo's path in any case
      const source = await this.pinnedCommits.open(git.repo.toLowerCase(), git.commit);
      return source === undefined ? undefined : { source, name: git.path };
    }
    const of = sourceOfBrick(functionId, await this.namespaces());
    return of === undefined ? undefined : { source: await this.open(of.namespace), name: of.path };
  }

  /**
   * The sources the user added that the app can read now, by namespace. The default sources
   * aren't among them: their dagboards, the app's samples, list in their sources alone.
   */
  async readable(): Promise<OpenSource[]> {
    const sources = await Promise.all((await this.added()).map((record) => this.opened(record).catch(() => undefined)));
    return sources.filter((source) => source !== undefined);
  }

  /** A source's brick's id in the app: `_private/<name>` in the browser workspace, `<namespace>/<name>` in another. */
  brickId(source: OpenSource, name: string): string {
    return `${source.browser ? BROWSER_BUCKET : source.namespace}/${name}`;
  }

  /** Stops hearing other tabs' changes, and lets go of the sources the user added. */
  close(): void {
    this.unwatch();
    this.listeners.clear();
    for (const connection of this.connections.values()) {
      void closeConnection(connection);
    }
    this.connections.clear();
    this.pinnedCommits.close();
    this.defaults?.close();
  }

  /** A source's title, by namespace. */
  async title(namespace: string): Promise<string> {
    if (namespace === BROWSER_NAMESPACE) {
      return BROWSER_TITLE;
    }
    const title = this.defaults?.title(namespace);
    if (title !== undefined) {
      return title;
    }
    return (await this.added()).find((record) => record.namespace === namespace)?.title ?? namespace;
  }

  /**
   * The access a source's place allows now, as a read of it finds it, kept in its record
   * where it changed. The connection that found it reads and writes as it says from then on, as a
   * synced folder's does. A read that can't tell keeps the access the source had.
   */
  async foundAccess(record: SourceRecord): Promise<{ access: SourceAccess; status: ConnectionStatus }> {
    const status = await this.connectionStatus(record);
    const access = status.access ?? record.access;
    if (access !== record.access) {
      await this.serially(() => this.keepAccess(record.namespace, access));
    }
    return { access, status };
  }

  // Keeps the access found for a source in its record, for the app's next start and its other tabs
  async keepAccess(namespace: string, access: SourceAccess): Promise<void> {
    const records = await this.added();
    const index = records.findIndex((record) => record.namespace === namespace);
    if (index >= 0 && records[index].access !== access) {
      await this.save(records.map((record, i) => (i === index ? { ...record, access } : record)));
    }
  }

  // What the source's connection says, or why it can't be opened now
  async connectionStatus(record: SourceRecord): Promise<ConnectionStatus> {
    try {
      return await (await this.connect(record)).status();
    } catch (err) {
      return { writable: false, error: messageOf(err) };
    }
  }

  async opened(record: SourceRecord): Promise<OpenSource> {
    const connection = await this.readableConnection(record);
    return {
      namespace: record.namespace, browser: false, store: connection.store, library: record.library, ...(this.untrusted(record) && { untrusted: true }),
      ...(connection.origin !== undefined && { origin: connection.origin }), ...(connection.hosts !== undefined && { hosts: connection.hosts }),
    };
  }

  // The source's connection, or UNAVAILABLE, with why, where the app can't open it now
  async readableConnection(record: SourceRecord): Promise<SourceConnection> {
    try {
      return await this.connect(record);
    } catch (err) {
      throw unreadable(record, err);
    }
  }

  untrusted(record: SourceRecord): boolean {
    const untrusted = this.drivers.get(record.kind)?.untrusted;
    return typeof untrusted === 'function' ? untrusted(record) : untrusted === true;
  }

  // The source's connection, opened once, and again after a failure
  connect(record: SourceRecord): Promise<SourceConnection> {
    let connection = this.connections.get(record.namespace);
    if (connection === undefined) {
      const driver = this.drivers.get(record.kind);
      const events = this.events(record.namespace);
      this.hear(record.namespace, events);
      connection = driver === undefined
        ? Promise.reject(new Error(`this app can't open ${record.kind} sources`))
        : driver.open(record, this.browser.store, events);
      this.keep(record.namespace, connection);
      connection.catch(() => {
        if (this.connections.get(record.namespace) === connection) {
          this.connections.delete(record.namespace);
        }
      });
    }
    return connection;
  }

  // Keeps a source's connection, and tells the changes its store hears while it's the one kept
  keep(namespace: string, connection: Promise<SourceConnection>): void {
    this.connections.set(namespace, connection);
    connection.then(({ store }) => store.onChange((change) => {
      if (this.connections.get(namespace) === connection) {
        this.tell({ ...change, namespace });
      }
    }), () => {});
  }

  private tell(change: SourcesChange): void {
    this.listeners.forEach((listener) => listener(change));
  }

  // What a source's connection tells: where it is now, which its record keeps, once the queue gets
  // to it, since a source opens in the queue's own calls. A connection let go of, as an update's
  // replaces it, or another tab's change of the record, is no longer heard, so what it says as it
  // closes doesn't undo the record.
  events(namespace: string): SourceEvents {
    const events: SourceEvents = {
      moved: (details) => {
        if (!this.unheard.has(events)) {
          void this.serially(() => this.keepDetails(namespace, details)).catch(() => {});
        }
      },
    };
    return events;
  }

  // Hears `events` for a source from now on, rather than its connection's before
  hear(namespace: string, events?: SourceEvents): void {
    const before = this.heard.get(namespace);
    if (before !== undefined && before !== events) {
      this.unheard.add(before);
    }
    if (events === undefined) {
      this.heard.delete(namespace);
    } else {
      this.heard.set(namespace, events);
    }
  }

  /**
   * Keeps a source's details as its connection says they are now, as a git source's commit moves
   * with each save, and the connection stays open. A git source's commit that its saves were
   * pushed as is the user's own code, so the workspace keeps it trusted.
   */
  private async keepDetails(namespace: string, details: JsonObject): Promise<void> {
    const records = await this.added();
    const index = records.findIndex((record) => record.namespace === namespace);
    if (index < 0 || JSON.stringify(records[index].details) === JSON.stringify(details)) {
      return;
    }
    await this.save(records.map((record, i) => (i === index ? { ...record, details } : record)));
    const { commit } = details;
    if (records[index].kind === 'git' && typeof commit === 'string' && details.base === undefined && (await readPinOf(this.browser.store, namespace, commit)) === undefined) {
      const now = this.now().toISOString();
      await savePin(this.browser.store, { repo: namespace, commit, kept: now, trusted: now });
    }
  }

  // Lets go of a source's connection, which opens again as its record says next time, and answers
  // when it's closed
  letGo(namespace: string): Promise<void> | undefined {
    const connection = this.connections.get(namespace);
    this.connections.delete(namespace);
    return closeConnection(connection);
  }

  // Has the kind's driver drop what it keeps in the workspace that no source needs now, if it can
  async collect(kind: AddedKind): Promise<void> {
    const records = (await this.added()).filter((record) => record.kind === kind);
    await this.drivers.get(kind)?.collect?.(records, this.browser.store).catch(() => {});
  }

  added(): Promise<SourceRecord[]> {
    this.records ??= readRecords(this.browser.store).then((records) => {
      this.forgetChanged(records);
      return records;
    }, (err: unknown) => {
      this.records = undefined;
      throw err;
    });
    return this.records;
  }

  async save(records: SourceRecord[]): Promise<void> {
    await writeRecords(this.browser.store, records);
    this.records = Promise.resolve(records);
    this.known = records;
  }

  // Lets go of the connections of the sources that another tab removed, or now reads elsewhere,
  // such as at a git source's newer commit, so they open as their records say
  private forgetChanged(records: SourceRecord[]): void {
    for (const was of this.known) {
      const now = records.find(({ namespace }) => namespace === was.namespace);
      if (now === undefined || now.kind !== was.kind || JSON.stringify(now.details) !== JSON.stringify(was.details)) {
        const connection = this.connections.get(was.namespace);
        this.connections.delete(was.namespace);
        this.hear(was.namespace);
        void closeConnection(connection);
      }
    }
    this.known = records;
  }

  indexOf(records: SourceRecord[], namespace: string): number {
    if (namespace === BROWSER_NAMESPACE || namespace === BROWSER_BUCKET) {
      throw browserWorkspace();
    }
    const title = this.defaults?.title(namespace);
    if (title !== undefined) {
      throw defaultSource(namespace, title);
    }
    if (this.libraries().includes(namespace)) {
      throw builtIn(namespace);
    }
    const index = records.findIndex((record) => record.namespace === namespace);
    if (index < 0) {
      throw new RpcError(Code.NOT_FOUND, `No source is called ${namespace}`);
    }
    return index;
  }

  serially<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
}
