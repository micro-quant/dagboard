// The sources the user added, as the browser workspace's store keeps them: all in one
// object, SOURCE_RECORDS, a google.protobuf.Struct since no proto describes them, in the order
// they were added:
//
//   workspace.sources   {"sources": [{"namespace", "kind", "title", "access", "library", "requiresEnvironment"?, "location"?, "added", "details"?}]}
//
// A workspace's export and its folder leave it out, as they do the widgets' sources, since a
// folder or a repo is where a source is on this device.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isObject } from '../json.ts';
import type { ObjectKey, ObjectStore, WriteBatch } from '../store/object-store.ts';
import type { AddedKind, SourceRecord } from './driver.ts';

/** The object the sources the user added are kept in. */
export const SOURCE_RECORDS: ObjectKey = { type: 'google.protobuf.Struct', id: 'workspace.sources' };

const KINDS: readonly AddedKind[] = ['folder', 'cloud', 'git'];

/** The sources the store keeps, in the order they were added, or none. */
export async function readRecords(store: ObjectStore): Promise<SourceRecord[]> {
  let object: JsonObject | null;
  try {
    object = (await store.get(SOURCE_RECORDS.type, SOURCE_RECORDS.id)).object;
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
      return [];
    }
    throw err;
  }
  const sources = object?.sources ?? [];
  if (!Array.isArray(sources)) {
    throw broken();
  }
  return sources.map(record);
}

/** Writes the sources, or deletes their object once there's none, so a workspace whose user added none has none. */
export async function writeRecords(store: ObjectStore, records: SourceRecord[]): Promise<void> {
  await store.write(recordsWrite(records));
}

/**
 * The write that keeps the sources, as writeRecords() keeps them, for a batch that writes them with
 * other objects in the same commit.
 */
export function recordsWrite(records: SourceRecord[]): WriteBatch {
  if (records.length === 0) {
    return { delete: [SOURCE_RECORDS] };
  }
  const sources = records.map((r): JsonObject => ({
    namespace: r.namespace, kind: r.kind, title: r.title, access: r.access, library: r.library,
    ...(r.requiresEnvironment !== undefined && { requiresEnvironment: r.requiresEnvironment }), ...(r.location !== undefined && { location: r.location }), added: r.added, ...(r.details !== undefined && { details: r.details }),
  }));
  return { save: [{ type: SOURCE_RECORDS.type, id: SOURCE_RECORDS.id, object: { '@type': SOURCE_RECORDS.type, sources } }] };
}

// A record as its JSON holds it
function record(json: JsonValue): SourceRecord {
  if (!isObject(json)) {
    throw broken();
  }
  const { namespace, kind, title, access, library, requiresEnvironment, location, added, details } = json;
  if (
    typeof namespace !== 'string' || !KINDS.includes(kind as AddedKind) || typeof title !== 'string'
    || (access !== 'read-only' && access !== 'read-write') || typeof library !== 'string' || typeof added !== 'string'
    || (requiresEnvironment !== undefined && typeof requiresEnvironment !== 'string')
    || (location !== undefined && typeof location !== 'string') || (details !== undefined && !isObject(details))
  ) {
    throw broken();
  }
  return {
    namespace, kind: kind as AddedKind, title, access, library, ...(requiresEnvironment !== undefined && { requiresEnvironment }),
    ...(location !== undefined && { location }), added,
    ...(details !== undefined && { details }),
  };
}

const broken = (): RpcError => new RpcError(Code.INTERNAL, `the workspace's ${SOURCE_RECORDS.id} isn't a list of sources`);
