// The connections of the sources the user added, as this tab opens them: each opened once, and
// again after a failure, and what each tells, which Sources hears from the connection it keeps
// alone.

import type { JsonObject } from '@bufbuild/protobuf';
import { messageOf } from '../../errors.ts';
import type { ObjectStore } from '../../store/object-store.ts';
import type { AddedKind, ConnectionStatus, SourceConnection, SourceDriver, SourceEvents, SourceRecord } from '../driver.ts';
import { closeConnection } from '../pinned-commits.ts';
import { TokenCantSee, TokenNeeded } from '../git-tokens.ts';
import { AccessNeeded, SignInNeeded } from '../synced.ts';
import { unreadable } from '../refusals.ts';
import type { SourcesChange } from './options.ts';

interface SourceConnectionsOptions {
  /** The browser workspace's store, which the drivers keep what they read in. */
  workspace: ObjectStore;
  /** The drivers of the kinds the user may add, by kind. */
  drivers: ReadonlyMap<AddedKind, SourceDriver>;
  /** The driver that opens a record, where it's another than its kind's, as the app's default sources'. Default: its kind's. */
  driverOf?: (record: SourceRecord) => SourceDriver | undefined;
  /** Tells a change that a kept connection's store heard. */
  tell: (change: SourcesChange) => void;
  /** Keeps where a source is now, as its connection says, while that connection is heard. */
  moved: (namespace: string, details: JsonObject) => void;
}

/** The connections of the sources the user added, by namespace, and what they tell. */
export class SourceConnections {
  readonly byNamespace = new Map<string, Promise<SourceConnection>>();
  // What those let go of told, which Sources no longer hears
  readonly unheard = new WeakSet<SourceEvents>();
  // What each source's connection tells
  private readonly heard = new Map<string, SourceEvents>();
  private readonly workspace: ObjectStore;
  private readonly driverOf: (record: SourceRecord) => SourceDriver | undefined;
  private readonly tell: (change: SourcesChange) => void;
  private readonly moved: (namespace: string, details: JsonObject) => void;

  constructor({ workspace, drivers, driverOf = (record) => drivers.get(record.kind), tell, moved }: SourceConnectionsOptions) {
    this.workspace = workspace;
    this.driverOf = driverOf;
    this.tell = tell;
    this.moved = moved;
  }

  // What the source's connection says, or why it can't be opened now
  async connectionStatus(record: SourceRecord): Promise<ConnectionStatus> {
    try {
      return await (await this.connect(record)).status();
    } catch (err) {
      return {
        writable: false, error: messageOf(err), ...(err instanceof SignInNeeded && { signIn: err.drive }),
        ...(err instanceof TokenNeeded && { askToken: { host: err.host, to: 'read' as const, ...(err.refused && { refused: true as const }) } }),
        // The host shows the token no such repo, so the window offers to replace it
        ...(err instanceof TokenCantSee && { askToken: { host: err.host, to: 'read' as const, unseen: true as const } }),
        ...(err instanceof AccessNeeded && { asksAccess: true, handle: err.handle }),
      };
    }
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
    const untrusted = this.driverOf(record)?.untrusted;
    return typeof untrusted === 'function' ? untrusted(record) : untrusted === true;
  }

  // The source's connection, opened once, and again after a failure
  connect(record: SourceRecord): Promise<SourceConnection> {
    let connection = this.byNamespace.get(record.namespace);
    if (connection === undefined) {
      const driver = this.driverOf(record);
      const events = this.events(record.namespace);
      this.hear(record.namespace, events);
      connection = driver === undefined
        ? Promise.reject(new Error(`this app can't open ${record.kind} sources`))
        : driver.open(record, this.workspace, events);
      this.keep(record.namespace, connection);
      connection.catch(() => {
        if (this.byNamespace.get(record.namespace) === connection) {
          this.byNamespace.delete(record.namespace);
        }
      });
    }
    return connection;
  }

  // Keeps a source's connection, and tells the changes its store hears while it's the one kept
  keep(namespace: string, connection: Promise<SourceConnection>): void {
    this.byNamespace.set(namespace, connection);
    connection.then(({ store }) => store.onChange((change) => {
      if (this.byNamespace.get(namespace) === connection) {
        this.tell({ ...change, namespace });
      }
    }), () => {});
  }

  // What a source's connection tells: where it is now, which its record keeps, once the queue gets
  // to it, since a source opens in the queue's own calls. A connection let go of, as an update's
  // replaces it, or another tab's change of the record, is no longer heard, so what it says as it
  // closes doesn't undo the record.
  events(namespace: string): SourceEvents {
    const events: SourceEvents = {
      moved: (details) => {
        if (!this.unheard.has(events)) {
          this.moved(namespace, details);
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

  // Lets go of a source's connection, which opens again as its record says next time, and answers
  // when it's closed
  letGo(namespace: string): Promise<void> | undefined {
    const connection = this.byNamespace.get(namespace);
    this.byNamespace.delete(namespace);
    return closeConnection(connection);
  }

  // Lets go of a source's connection and no longer hears what it tells, as when another tab
  // removed the source or now reads it elsewhere
  forget(namespace: string): void {
    const connection = this.byNamespace.get(namespace);
    this.byNamespace.delete(namespace);
    this.hear(namespace);
    void closeConnection(connection);
  }

  /** Lets go of every connection. */
  close(): void {
    for (const connection of this.byNamespace.values()) {
      void closeConnection(connection);
    }
    this.byNamespace.clear();
  }
}
