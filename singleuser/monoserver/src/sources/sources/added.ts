// The sources (sources.ts) the user adds: the kinds they may add, the list of the sources, the
// app's default sources last, adding one, changing its name, title or access, reading it at a
// newer version, and removing it, with what removing it takes with it.

import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  BROWSER_NAMESPACE, isPublishedNamespace, localNameFor, localNameProblem, SOURCE_KINDS, type AddSourceRequest, type ApplyUpdateRequest, type Source,
  type SourceAccess, type SourceDagboard, type SourceSample, type SourceUpdateReview, type SourceUsage, type UpdateSourceRequest,
} from '@microquant/contracts/sources';
import { messageOf } from '../../errors.ts';
import type { AddedKind, LocatedSource, SourceConnection, SourceDriver, SourceEvents, SourceRecord } from '../driver.ts';
import { usesSource } from '../dagboard-bricks.ts';
import { compareEnvironment, refuseBlocked } from '../environment-differences.ts';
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
    return SOURCE_KINDS.filter((kind): kind is AddedKind => kind !== 'browser' && kind !== 'default' && this.ctx.drivers.has(kind));
  }

  async list(): Promise<Source[]> {
    return [
      await this.browserSource(), ...(await Promise.all((await this.ctx.added()).map((record) => this.source(record)))), ...((await this.ctx.defaults?.list()) ?? []),
    ];
  }

  add(request: AddSourceRequest): Promise<Source> {
    return this.ctx.serially(async () => {
      const { located, namespace, access, records } = await this.plan(request);
      const compared = await compareEnvironment(located, this.ctx.environments);
      if (request.acceptDifferences !== true) {
        refuseBlocked(located, compared);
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
    const located = await driver.locate(request, this.ctx.browser.store, { dryRun });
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
      const records = await this.ctx.added();
      const index = this.ctx.indexOf(records, namespace);
      await this.ctx.save(records.filter((_, i) => i !== index));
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
    const records = await this.ctx.added();
    const record = records[this.ctx.indexOf(records, namespace)];
    const own = await this.ctx.opened(record).then(({ store }) => store.list(DAGBOARD), () => []);
    const local = new Set(await localCommits(this.ctx.browser.store, namespace));
    const using: SourceDagboard[] = [];
    for (const source of [this.ctx.browser, ...(await this.ctx.readable()).filter((other) => other.namespace !== namespace)]) {
      const ids = (await source.store.list(DAGBOARD)).filter(({ object }) => usesSource(object, namespace, local)).map(({ id }) => id);
      using.push(...ids.sort().map((id) => ({ source: source.namespace, id })));
    }
    return { namespace, using, own: own.map(({ id }) => id).sort() };
  }

  async reviewUpdate(namespace: string): Promise<SourceUpdateReview> {
    const records = await this.ctx.added();
    const record = records[this.ctx.indexOf(records, namespace)];
    const connection = await this.ctx.connections.readableConnection(record);
    if (connection.review === undefined) {
      throw unversioned(record);
    }
    return { namespace: record.namespace, ...(await connection.review()) };
  }

  applyUpdate({ namespace, version }: ApplyUpdateRequest): Promise<Source> {
    return this.ctx.serially(async () => {
      const records = await this.ctx.added();
      const index = this.ctx.indexOf(records, namespace);
      const record = records[index];
      const driver = this.ctx.drivers.get(record.kind);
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
        await this.ctx.save(records.map((r, i) => (i === index ? updated : r)));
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
    return {
      namespace: record.namespace, kind: record.kind, title: record.title, access, library: record.library,
      published: isPublishedNamespace(record.namespace), ...(record.location !== undefined && { location: record.location }), added: record.added,
      ...(handle !== undefined && { handle }), ...(this.ctx.connections.untrusted(record) && { untrusted: true }),
      ...(record.details?.private === true && { private: true }),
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
