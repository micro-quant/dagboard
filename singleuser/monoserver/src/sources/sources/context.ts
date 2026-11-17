// What the parts of the sources (sources.ts) share: the options, the records of the sources the user
// added, as this tab knows them, their connections (connections.ts), the queue that adds, updates
// and removes one at a time, and the lookups every part makes of a source by its namespace.

import type { JsonObject } from '@bufbuild/protobuf';
import { gitReference } from '@microquant/contracts/dgb';
import { ROOT_ORG } from '@microquant/contracts/names';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  BROWSER_BUCKET, BROWSER_NAMESPACE, libraryBrickForms, sourceOfBrick, type LibraryBrickForms, type SourceAccess,
} from '@microquant/contracts/sources';
import { R_ALLOWED, R_BASE } from '@microquant/webr-host/environment';
import { LIBRARY_RELEASES, type LibraryReleases } from '../../bundles/library-note.ts';
import type { SaveRequest } from '../../store/object-store.ts';
import { isDefaultRecord, type DefaultSources } from '../default.ts';
import type { AddedKind, ConnectionStatus, SourceDriver, SourceRecord } from '../driver.ts';
import type { AppEnvironments } from '../environment-differences.ts';
import { PinnedCommits } from '../pinned-commits.ts';
import { pinSave, readPinOf } from '../pinned.ts';
import { readRecords, recordsWrite, SOURCE_RECORDS, writeRecords } from '../records.ts';
import { browserWorkspace, builtIn, defaultSource, unknownSource } from '../refusals.ts';
import { SourceConnections } from './connections.ts';
import { BROWSER_TITLE, type OpenSource, type SourcesChange, type SourcesOptions } from './options.ts';

export { BROWSER_TITLE, DAGBOARD, type OpenSource, type SourcesChange, type SourcesOptions } from './options.ts';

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
  readonly browserLibrary: () => Promise<string>;
  readonly now: () => Date;
  readonly appLibrary: () => string | undefined;
  readonly libraryReleases: LibraryReleases;
  // The app's environments, which a source's is compared with before it's added
  readonly environments: AppEnvironments;
  readonly connections: SourceConnections;
  readonly pinnedCommits: PinnedCommits;
  // Every record the workspace keeps, the default sources' among them
  private records?: Promise<SourceRecord[]>;
  // The records as this tab last read or wrote them, to tell what another tab changed
  private known: SourceRecord[] = [];
  // Adds, updates and removes, one at a time
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unwatch: () => void;
  private readonly listeners = new Set<(change: SourcesChange) => void>();

  constructor({
    browser, drivers = [], defaults, shortLibraries = defaults?.libraries() ?? [], libraries, browserLibrary = async () => BROWSER_NAMESPACE, now = () => new Date(),
    appLibrary = () => undefined, libraryReleases = LIBRARY_RELEASES, environment = async () => undefined,
    workspaceRelease = async () => (await environment())?.release, runtimes = () => [],
    rEnvironment = async () => ({ base: [...R_BASE], packages: [...R_ALLOWED] }), workspacePyenv,
  }: SourcesOptions) {
    this.browser = { namespace: BROWSER_NAMESPACE, browser: true, store: browser };
    this.drivers = new Map(drivers.map((driver) => [driver.kind, driver]));
    this.defaults = defaults;
    this.shortLibraries = [...shortLibraries];
    if (shortLibraries.length > 0) {
      this.libraryIds = libraryBrickForms(shortLibraries);
    }
    this.libraries = libraries;
    this.browserLibrary = browserLibrary;
    this.now = now;
    this.appLibrary = appLibrary;
    this.libraryReleases = libraryReleases;
    this.environments = { environment, workspaceRelease, runtimes, rEnvironment, ...(workspacePyenv !== undefined && { workspacePyenv }) };
    this.connections = new SourceConnections({
      workspace: browser, drivers: this.drivers, tell: (change) => this.tell(change),
      driverOf: (record) => (defaults !== undefined && isDefaultRecord(record) ? defaults : this.drivers.get(record.kind)),
      moved: (namespace, details) => void this.serially(() => this.keepDetails(namespace, details)).catch(() => {}),
    });
    this.pinnedCommits = new PinnedCommits(browser, () => this.drivers.get('git'));
    defaults?.attach((namespace, details) => void this.serially(() => this.keepDetails(namespace, details)).catch(() => {}));
    // Another tab's add or remove is read again at the next call, and at once where the default
    // sources' library code follows them
    this.unwatch = browser.onChange(({ type, id }) => {
      if (type === SOURCE_RECORDS.type && id === SOURCE_RECORDS.id) {
        this.records = undefined;
        this.tell({ sources: true });
        if (defaults !== undefined) {
          void this.all().catch(() => {});
        }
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
      return this.opened(await this.defaultRecord(namespace));
    }
    const records = await this.added();
    return this.opened(records[this.indexOf(records, namespace)]);
  }

  /** The workspace's record of the default source `namespace`, or NOT_FOUND where it was removed. */
  async defaultRecord(namespace: string): Promise<SourceRecord> {
    const record = (await this.defaultRecords()).find((found) => found.namespace === namespace);
    if (record === undefined) {
      throw new RpcError(Code.NOT_FOUND, `${this.defaults?.title(namespace) ?? namespace} was removed from this workspace: add the default libraries back to read it`);
    }
    return record;
  }

  /** The source an object store request's bucket names, as Sources.ofBucket() says. */
  async ofBucket(bucket: string, org = ROOT_ORG): Promise<OpenSource> {
    if (bucket === BROWSER_NAMESPACE || bucket.startsWith('_')) {
      return this.browser;
    }
    if (this.defaults?.has(bucket) === true) {
      return this.open(bucket);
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
    this.connections.close();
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
    const status = await this.connections.connectionStatus(record);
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

  async opened(record: SourceRecord): Promise<OpenSource> {
    const connection = await this.connections.readableConnection(record);
    return {
      namespace: record.namespace, browser: false, store: connection.store, library: record.library, ...(this.connections.untrusted(record) && { untrusted: true }),
      ...(connection.origin !== undefined && { origin: connection.origin }), ...(connection.hosts !== undefined && { hosts: connection.hosts }),
    };
  }

  private tell(change: SourcesChange): void {
    this.listeners.forEach((listener) => listener(change));
  }

  /**
   * Keeps a source's details as its connection says they are now, as a git source's commit moves
   * with each save, and the connection stays open. A git source's commit that its saves were
   * pushed as is the user's own code, so the workspace keeps it trusted. Its pin is written in the
   * same commit as the record that moves the source to it, so no tab, and no later start after one
   * that stopped in between, finds the source at a commit of the user's own that isn't trusted.
   */
  private async keepDetails(namespace: string, details: JsonObject): Promise<void> {
    const records = await this.all();
    const index = records.findIndex((record) => record.namespace === namespace);
    if (index < 0 || JSON.stringify(records[index].details) === JSON.stringify(details)) {
      return;
    }
    const pins: SaveRequest[] = [];
    const { commit } = details;
    if (records[index].kind === 'git' && !isDefaultRecord(records[index]) && typeof commit === 'string' && details.base === undefined && (await readPinOf(this.browser.store, namespace, commit)) === undefined) {
      const now = this.now().toISOString();
      pins.push(pinSave({ repo: namespace, commit, kept: now, trusted: now }));
    }
    await this.saveAll(records.map((record, i) => (i === index ? { ...record, details } : record)), pins);
  }

  // Has the kind's driver drop what it keeps in the workspace that no source needs now, if it can
  async collect(kind: AddedKind): Promise<void> {
    // The default sources' records keep their commits too
    const records = (await this.all()).filter((record) => record.kind === kind);
    await this.drivers.get(kind)?.collect?.(records, this.browser.store).catch(() => {});
  }

  /** The sources the user added, but for the app's default sources. */
  async added(): Promise<SourceRecord[]> {
    return (await this.all()).filter((record) => !isDefaultRecord(record));
  }

  /** The workspace's records of the app's default sources, or none where the app has none. */
  async defaultRecords(): Promise<SourceRecord[]> {
    return this.defaults === undefined ? [] : (await this.all()).filter((record) => isDefaultRecord(record) && this.defaults!.has(record.namespace));
  }

  // Every record, with the default sources the workspace was never given added, once, and the
  // default sources' library code made from them
  private all(): Promise<SourceRecord[]> {
    this.records ??= readRecords(this.browser.store).then(async (read) => {
      let records = read;
      const defaults = this.defaults;
      if (defaults !== undefined) {
        const given = await defaults.toGive(records.filter(isDefaultRecord));
        if (given !== undefined) {
          if (given.length > 0) {
            records = [...records, ...given];
            await writeRecords(this.browser.store, records);
          }
          await defaults.markGiven();
        }
        void defaults.refresh(records.filter((record) => isDefaultRecord(record) && defaults.has(record.namespace)));
      }
      this.forgetChanged(records);
      return records;
    }, (err: unknown) => {
      this.records = undefined;
      throw err;
    });
    return this.records;
  }

  /** Keeps the sources the user added, `records`, and the default sources' as they are. */
  async save(records: SourceRecord[]): Promise<void> {
    await this.saveAll([...records.filter((record) => !isDefaultRecord(record)), ...(await this.all()).filter(isDefaultRecord)]);
  }

  /** Keeps the default sources' records, `records`, and the sources the user added as they are. */
  async saveDefaults(records: SourceRecord[]): Promise<void> {
    await this.saveAll([...(await this.added()), ...records]);
  }

  // Keeps every record, and saves the objects `alsoSave` in the same commit, so all are written or none are
  private async saveAll(records: SourceRecord[], alsoSave: SaveRequest[] = []): Promise<void> {
    const write = recordsWrite(records);
    await this.browser.store.write({ ...write, save: [...(write.save ?? []), ...alsoSave] });
    this.records = Promise.resolve(records);
    this.known = records;
    void this.defaults?.refresh(records.filter((record) => isDefaultRecord(record) && this.defaults!.has(record.namespace)));
  }

  // Lets go of the connections of the sources that another tab removed, or now reads elsewhere,
  // such as at a git source's newer commit, so they open as their records say
  private forgetChanged(records: SourceRecord[]): void {
    for (const was of this.known) {
      const now = records.find(({ namespace }) => namespace === was.namespace);
      if (now === undefined || now.kind !== was.kind || JSON.stringify(now.details) !== JSON.stringify(was.details)) {
        this.connections.forget(was.namespace);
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
