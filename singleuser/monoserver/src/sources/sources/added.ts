// The sources (sources.ts) the user adds: the kinds they may add, the list of the sources, the
// app's default sources last, adding one, changing its name, title or access, reading it at a
// newer version, and removing it, with what removing it takes with it, and adding the default
// sources back.

import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  BROWSER_NAMESPACE, isPublishedNamespace, LIBRARY_PREFIX, type MissingDefaultSource, localNameFor, localNameProblem, SOURCE_KINDS, type AddSourceRequest, type ApplyUpdateRequest, type Source,
  type SourceAccess, type SourceDagboard, type SourceRepo, type SourceSample, type SourceUpdateReview, type SourceUsage, type UpdateSourceRequest,
} from '@microquant/contracts/sources';
import { format4Unwritten } from '../../bundles/repo.ts';
import { messageOf } from '../../errors.ts';
import { isObject } from '../../json.ts';
import type { AddedKind, LocatedSource, SourceConnection, SourceDriver, SourceEvents, SourceRecord } from '../driver.ts';
import { everyBrickIdOf, usesSource } from '../dagboard-bricks.ts';
import { isDefaultRecord } from '../default.ts';
import { chosenFixes, compareEnvironment, refuseBlocked } from '../environment-differences.ts';
import { closeConnection } from '../pinned-commits.ts';
import { localCommits } from '../pinned.ts';
import { readOnly, unversioned } from '../refusals.ts';
import { BROWSER_TITLE, DAGBOARD, type SourcesContext } from './context.ts';
import type { SourcePins } from './pins.ts';

/** A request to add a source, as its kind's driver finds it, with its namespace and access, and the records it's added to. */
interface PlannedSource {
  located: LocatedSource;
  namespace: string;
  access: SourceAccess;
  records: SourceRecord[];
}

/** The sources the user adds, changes and removes, for Sources. */
export class AddedSources {
  private readonly ctx: SourcesContext;
  private readonly pins: SourcePins;

  constructor(ctx: SourcesContext, pins: SourcePins) {
    this.ctx = ctx;
    this.pins = pins;
  }

  kinds(): AddedKind[] {
    return SOURCE_KINDS.filter((kind): kind is AddedKind => kind !== 'browser' && this.ctx.drivers.has(kind));
  }

  async list(): Promise<Source[]> {
    const order = this.ctx.defaults?.names() ?? [];
    const defaults = (await this.ctx.defaultRecords()).sort((a, b) => order.indexOf(a.namespace) - order.indexOf(b.namespace));
    return [
      await this.browserSource(), ...(await Promise.all([...(await this.ctx.added()), ...defaults].map((record) => this.source(record)))),
    ];
  }

  /** The app's default sources the workspace doesn't have. */
  async missingDefaults(): Promise<MissingDefaultSource[]> {
    return this.ctx.defaults?.missing(await this.ctx.defaultRecords()) ?? [];
  }

  /** Adds back the app's default sources the workspace doesn't have, at the release the app names. */
  addDefaults(): Promise<void> {
    return this.ctx.serially(async () => {
      const { defaults } = this.ctx;
      if (defaults === undefined) {
        throw new RpcError(Code.FAILED_PRECONDITION, 'This app has no default sources');
      }
      const records = await this.ctx.defaultRecords();
      const missing = defaults.missing(records);
      if (missing.length > 0) {
        const pins = new Map(missing.map((pin) => [pin.name, pin]));
        await this.ctx.saveDefaults([...records, ...defaults.names().flatMap((name) => {
          const pin = pins.get(name);
          return pin === undefined ? [] : [defaults.recordOf(pin)];
        })]);
      }
    });
  }

  // A record by its namespace: a default source's, or one the user added, as indexOf() finds it
  private async recordOf(namespace: string): Promise<{ record: SourceRecord; records: SourceRecord[]; index: number; isDefault: boolean }> {
    if (this.ctx.defaults?.has(namespace) === true) {
      const record = await this.ctx.defaultRecord(namespace);
      const records = await this.ctx.defaultRecords();
      return { record, records, index: records.indexOf(record), isDefault: true };
    }
    const records = await this.ctx.added();
    const index = this.ctx.indexOf(records, namespace);
    return { record: records[index], records, index, isDefault: false };
  }

  add(request: AddSourceRequest): Promise<Source> {
    return this.ctx.serially(async () => {
      const { located, namespace, access, records } = await this.plan(request);
      const compared = await compareEnvironment(located, this.ctx.environments);
      if (request.acceptDifferences !== true) {
        refuseBlocked(located, compared);
      }
      // The packages the user chose of its preview's fixes go in the workspace's own pyenv.json first
      const fixes = request.addPackages === undefined ? {} : chosenFixes(located, request.addPackages, compared);
      if (Object.keys(fixes).length > 0) {
        await this.ctx.environments.workspacePyenv!.add(fixes);
      }
      const { requiresEnvironment: requires } = located;
      const record: SourceRecord = {
        namespace, kind: request.kind, title: request.title?.trim() || located.title, access, library: located.library,
        ...(requires !== undefined && { requiresEnvironment: requires }),
        ...(located.location !== undefined && { location: located.location }), added: this.ctx.now().toISOString(),
        ...(located.details !== undefined && { details: located.details }),
      };
      await this.ctx.save([...records, record]);
      return this.source(record);
    });
  }

  // The source a request names, through its kind's driver, with its namespace and access, which
  // add() checks as it adds it, and the records it's added to
  async plan(request: AddSourceRequest, { dryRun = false } = {}): Promise<PlannedSource> {
    const driver = this.ctx.drivers.get(request.kind);
    if (driver === undefined) {
      throw new RpcError(Code.UNIMPLEMENTED, `The app can't add ${request.kind} sources yet`);
    }
    const found = await driver.locate(request, this.ctx.browser.store, { dryRun });
    // The app writes format 3 alone, which it would write beside a format-4 source's files
    const located = found.format === 4 ? { ...found, writable: false, readOnly: format4Unwritten(found.title) } : found;
    const records = await this.ctx.added();
    const namespace = this.namespaceFor(request, located, records.map((record) => record.namespace));
    const access: SourceAccess = request.access ?? (located.writable ? 'read-write' : 'read-only');
    if (access === 'read-write' && !located.writable) {
      throw readOnly(namespace, `${located.readOnly ?? `The app may not write to ${located.title}`}, so it can be added read-only only`);
    }
    return { located, namespace, access, records };
  }

  // The namespace a new source gets, beside those `taken`: a published source's URI, or the local
  // name the request asks for, or one from its library's name
  private namespaceFor(request: AddSourceRequest, located: LocatedSource, taken: string[]): string {
    if (located.uri !== undefined) {
      if (request.name !== undefined) {
        throw new RpcError(Code.INVALID_ARGUMENT, `${located.uri} is published, so its URI is its name`);
      }
      if (taken.includes(located.uri)) {
        throw new RpcError(Code.ALREADY_EXISTS, `${located.uri} is a source already`);
      }
      return located.uri;
    }
    if (request.name !== undefined) {
      this.checkName(request.name, taken);
      return request.name;
    }
    return localNameFor(located.library, taken, this.ctx.reserved());
  }

  update({ namespace, name, title, access }: UpdateSourceRequest): Promise<Source> {
    return this.ctx.serially(async () => {
      const records = await this.ctx.added();
      const index = this.ctx.indexOf(records, namespace);
      const record = { ...records[index] };
      if (name !== undefined && name !== namespace) {
        if (isPublishedNamespace(namespace)) {
          throw new RpcError(Code.INVALID_ARGUMENT, `${namespace} is published, so its URI is its name`);
        }
        this.checkName(name, records.filter((_, i) => i !== index).map((r) => r.namespace));
        record.namespace = name;
      }
      if (title !== undefined) {
        if (title.trim() === '') {
          throw new RpcError(Code.INVALID_ARGUMENT, "A source's title can't be empty");
        }
        record.title = title.trim();
      }
      if (access !== undefined && access !== record.access) {
        if (access === 'read-write' && !(await this.ctx.connections.connectionStatus(record)).writable) {
          throw readOnly(namespace, `The app may not write to ${record.title}, so it stays read-only`);
        }
        record.access = access;
      }
      await this.ctx.save(records.map((r, i) => (i === index ? record : r)));
      const connection = this.ctx.connections.byNamespace.get(namespace);
      this.ctx.connections.byNamespace.delete(namespace);
      if (record.access !== records[index].access) {
        // It opens again, so its driver reads it, and writes it, as its access now says
        void closeConnection(connection);
      } else if (connection !== undefined) {
        this.ctx.connections.byNamespace.set(record.namespace, connection);
      }
      return this.source(record);
    });
  }

  remove(namespace: string, { removePinned = false }: { removePinned?: boolean } = {}): Promise<void> {
    return this.ctx.serially(async () => {
      const { records, index, isDefault } = await this.recordOf(namespace);
      const kept = records.filter((_, i) => i !== index);
      await (isDefault ? this.ctx.saveDefaults(kept) : this.ctx.save(kept));
      const closed = this.ctx.connections.letGo(namespace);
      // What the browser keeps of it goes once it's closed, as an open in flight would make it again
      void Promise.resolve(closed).then(() => this.ctx.drivers.get(records[index].kind)?.forget?.(records[index])).catch(() => {});
      if (removePinned) {
        await this.pins.dropPins(namespace);
      }
      await this.ctx.collect(records[index].kind);
    });
  }

  async usage(namespace: string): Promise<SourceUsage> {
    const { record, isDefault } = await this.recordOf(namespace);
    const own = await this.ctx.opened(record).then(({ store }) => store.list(DAGBOARD), () => []);
    const local = new Set(await localCommits(this.ctx.browser.store, namespace));
    // A default source's dagboards use it by its libraries' bricks, in either form of their ids
    const libraries = isDefault ? this.ctx.defaults!.librariesOf(namespace) : [];
    const uses = (object: Parameters<typeof usesSource>[0]) => (isDefault
      ? everyBrickIdOf(object).some((id) => libraries.some((library) => id.startsWith(`${library}/`) || id.startsWith(`${LIBRARY_PREFIX}/${library}/`)))
      : usesSource(object, namespace, local));
    const using: SourceDagboard[] = [];
    for (const source of [this.ctx.browser, ...(await this.ctx.readable()).filter((other) => other.namespace !== namespace)]) {
      const ids = (await source.store.list(DAGBOARD)).filter(({ object }) => uses(object)).map(({ id }) => id);
      using.push(...ids.sort().map((id) => ({ source: source.namespace, id })));
    }
    return { namespace, using, own: own.map(({ id }) => id).sort() };
  }

  async reviewUpdate(namespace: string): Promise<SourceUpdateReview> {
    const { record } = await this.recordOf(namespace);
    const connection = await this.ctx.connections.readableConnection(record);
    if (connection.review === undefined) {
      throw unversioned(record);
    }
    return { namespace: record.namespace, ...(await connection.review()) };
  }

  applyUpdate({ namespace, version }: ApplyUpdateRequest): Promise<Source> {
    return this.ctx.serially(async () => {
      const { records, index, record, isDefault } = await this.recordOf(namespace);
      const driver = isDefault ? this.ctx.defaults : this.ctx.drivers.get(record.kind);
      const details = driver?.pin?.(record, version);
      if (driver === undefined || details === undefined) {
        throw unversioned(record);
      }
      const pinned: SourceRecord = { ...record, details };
      if (JSON.stringify(pinned.details) === JSON.stringify(record.details)) {
        return this.source(record);
      }
      const events = this.ctx.connections.events(namespace);
      const connection = await this.openAt(driver, pinned, version, events);
      // The release its library requires there, which the workspace's environment names as a need
      const updated = withRequires(pinned, connection.requires);
      try {
        const kept = records.map((r, i) => (i === index ? updated : r));
        await (isDefault ? this.ctx.saveDefaults(kept) : this.ctx.save(kept));
      } catch (err) {
        this.ctx.connections.unheard.add(events);
        connection.close();
        throw err;
      }
      const old = this.ctx.connections.byNamespace.get(namespace);
      this.ctx.connections.hear(namespace, events);
      this.ctx.connections.keep(namespace, Promise.resolve(connection));
      void closeConnection(old);
      await this.ctx.collect(record.kind);
      return this.source(updated);
    });
  }

  // A source's connection opened at the version `record` pins, `version`, with `events`, which are
  // no longer heard where it can't be opened, or opens without what it holds at that version, as
  // a drive's folder that changed again
  private async openAt(driver: SourceDriver, record: SourceRecord, version: string, events: SourceEvents): Promise<SourceConnection> {
    let connection: SourceConnection;
    try {
      connection = await driver.open(record, this.ctx.browser.store, events);
    } catch (err) {
      this.ctx.connections.unheard.add(events);
      throw new RpcError(Code.UNAVAILABLE, `The app can't read ${record.title} at ${version}: ${messageOf(err)}`);
    }
    const { error } = await connection.status();
    if (error !== undefined) {
      this.ctx.connections.unheard.add(events);
      connection.close();
      throw new RpcError(Code.UNAVAILABLE, `The app can't read ${record.title} at ${version}: ${error}`);
    }
    return connection;
  }

  private async browserSource(): Promise<Source> {
    const status = await this.ctx.browser.store.status();
    const folder = status.location === 'folder' ? status : undefined;
    return {
      namespace: BROWSER_NAMESPACE, kind: 'browser', title: BROWSER_TITLE, access: 'read-write', library: await this.ctx.browserLibrary(),
      published: false, ...(folder !== undefined && { location: folder.folder }),
      status: {
        writable: true, ...(folder?.lastSync !== undefined && { lastRead: folder.lastSync }),
        ...(folder?.missing === true && { error: `The folder ${folder.folder} is gone: choose it again in Settings` }),
      },
    };
  }

  private async source(record: SourceRecord): Promise<Source> {
    const [{ handle, access: found, ...status }, samples] = await Promise.all([this.ctx.connections.connectionStatus(record), this.samples(record)]);
    const access = found ?? record.access;
    if (access !== record.access) {
      // Kept once the queue gets to it, since this read may be one of the queue's own calls
      void this.ctx.serially(() => this.ctx.keepAccess(record.namespace, access)).catch(() => {});
    }
    const isDefault = isDefaultRecord(record) && this.ctx.defaults?.has(record.namespace) === true;
    return {
      namespace: record.namespace, kind: record.kind, title: record.title, access, library: record.library,
      ...(isDefault && { default: true as const, libraries: this.ctx.defaults!.librariesOf(record.namespace) }),
      published: isPublishedNamespace(record.namespace), ...(record.location !== undefined && { location: record.location }), added: record.added,
      ...(isDefault && { location: defaultLocation(record) }),
      ...(handle !== undefined && { handle }), ...(this.ctx.connections.untrusted(record) && { untrusted: true }),
      ...(record.details?.private === true && { private: true }), ...repoOf(record),
      status: { ...status, writable: access === 'read-write' && status.writable }, ...(samples.length > 0 && { samples }),
    };
  }

  // The sample dagboards the source's index lists, or none while it can't be opened
  private async samples(record: SourceRecord): Promise<SourceSample[]> {
    return (await this.ctx.connections.connect(record).catch(() => undefined))?.samples ?? [];
  }

  private checkName(name: string, taken: string[]): void {
    const problem = localNameProblem(name, taken, this.ctx.reserved());
    if (problem !== undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, problem);
    }
  }
}

// A git source's repo, on GitHub, GitLab or a git server, as its record's details keep it, which a
// token of its own may read: none for another source
function repoOf(record: SourceRecord): { repo?: SourceRepo } {
  if (record.kind !== 'git') {
    return {};
  }
  const { repo, server } = record.details ?? {};
  const at = isObject(repo) ? repo : isObject(server) ? server : undefined;
  return at !== undefined && typeof at.host === 'string' && typeof at.path === 'string'
    ? { repo: { host: at.host as SourceRepo['host'], path: at.path } }
    : {};
}

// Where a default source is, for the user: its repo, at the tag it was read at
function defaultLocation(record: SourceRecord): string {
  const { repo, ref } = record.details ?? {};
  const path = typeof repo === 'object' && repo !== null && !Array.isArray(repo) ? (repo as { host?: unknown; path?: unknown }) : {};
  const at = `https://${String(path.host)}/${String(path.path)}`;
  return typeof ref === 'string' ? `${at} at ${ref}` : at;
}

// A source's record with the release its library requires as `requires`, what its connection
// says of the version it reads, or as it is where the connection says nothing
function withRequires(record: SourceRecord, requires: SourceConnection['requires']): SourceRecord {
  if (requires === undefined) {
    return record;
  }
  const { requiresEnvironment, ...rest } = record;
  return requires.environment === requiresEnvironment
    ? record
    : { ...rest, ...(requires.environment !== undefined && { requiresEnvironment: requires.environment }) };
}
