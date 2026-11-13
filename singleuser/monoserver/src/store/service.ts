// sos's SimpleObjectStore methods over the object store, in the gateway's JSON, for the port
// router: what studio calls for dagboards and user settings, with sos's errors. The org and
// bucket a request names select nothing, since the edition has one workspace, and a listing
// names it as _root's _private bucket. The rest of SimpleObjectStore (buckets, history, and the
// batch and streaming methods, which sos leaves unimplemented) isn't served.
//
// A workspace dagboard that pins several commits of one git library is aligned on one as it's
// saved, where it passes the check a library's update runs (sources/library-updates.ts). A
// workspace dagboard saved with other git libraries' commits than it pinned, or deleted while it
// pins some, has the lock's state recorded before and after, in the lock's history
// (sources/lock-history.ts), which a rollback goes back to.
//
// Saving or deleting a dagboard deletes its snapshot in the same write, so that a snapshot the
// dagboard page shows always matches the DAG it's shown with, and deleting one forgets where
// it came from, if it came from outside, and deletes its picture.
//
// With the sources the user added, a bucket that names one by its namespace is that
// source's store, `_private`, `workspace` and the other buckets starting with `_` the workspace's,
// as before, and any other of the app's org, `_root`, is refused with NOT_FOUND, so that a removed
// source's dagboard never reads, replaces or deletes the workspace's of that name. Another
// org's buckets, such as mq-init's fixtures name, are the workspace's. A dagboard saved into a source names
// that source's bricks as their stored ids, `_private/<name>` in its store, pins a git source's to
// its commit, and is refused with CROSS_SOURCE when it uses another plain-file source's;
// one read from it names them `<namespace>/<name>`. With default sources, a dagboard of any source
// reads with their libraries' bricks as `<library>/<module.path>`, and is saved with their stored
// ids, `_root.lib/<library>/<module.path>`. Once dagboards are saved or deleted, the git
// libraries' commits that none pins any more are dropped.
// Saving or deleting a dagboard in a source the app may not write is refused with READ_ONLY_SOURCE.
// A listing of every bucket, `*`, as the app's dagboards' list asks for, lists every source's that
// the app can read now, each with its bucket, after the workspace's.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { StringArraySchema } from '@microquant/contracts/shared/wire_types';
import { forgetSource } from '../bundles/sources.ts';
import { JsonFields, readMessage, type GatewayMethods } from '../request.ts';
import { pinsOf } from '../sources/dagboard-bricks.ts';
import type { OpenSource, Sources } from '../sources/sources.ts';
import { readAny } from './any.ts';
import { objectId, type ObjectKey, type ObjectStore } from './object-store.ts';
import type { ObjectMetadataJson, ObjectResponseJson, ObjectsMetadataJson, SearchMetadataJson } from './types.ts';

/** The one workspace's org and bucket. */
export const ROOT_ORG = '_root';
export const PRIVATE_BUCKET = '_private';

/** The object type dagboards are stored as. */
export const DAGBOARD = 'mq.dagboard.Dagboard';

/** The object type of a dagboard's snapshot, the results it last computed, stored under the dagboard's id. */
export const SNAPSHOT = 'mq.dag.DagResults';

/**
 * A dagboard's picture, an SVG of its first chart that the app keeps when it saves the
 * dagboard after a compute, and the home's cards show: `{"svg"}`, a google.protobuf.Struct since no
 * proto describes it, under preview/<the dagboard's id>. It outlasts the dagboard's saves.
 */
export const previewKey = (id: string): ObjectKey => ({ type: 'google.protobuf.Struct', id: `preview/${id}` });

/**
 * The version of the default library a dagboard was built with, as the runtime lock of the
 * bundle it came from names it: `{"library"}`, a google.protobuf.Struct, under built-with/<the
 * dagboard's id>. An import that writes the dagboard writes it (bundles/library-note.ts).
 */
export const builtWithKey = (id: string): ObjectKey => ({ type: 'google.protobuf.Struct', id: `built-with/${id}` });

const SERVICE = 'mq.object_store.SimpleObjectStore';
/** The bucket name a listing of every bucket asks for. */
const ALL_BUCKETS = '*';

/** A workspace dagboard as it's saved, by its id, with its git libraries aligned (LibraryUpdates.alignOnSave). */
type AlignOnSave = (id: string, object: JsonValue | undefined) => Promise<JsonValue | undefined>;

/** Records the lock's state in its history, which never rejects (LibraryUpdates.recordLock). */
type RecordLock = () => Promise<void>;

/** What the store's methods ask of the sources the user added. */
type SourceStores = Pick<Sources, 'browser' | 'readable' | 'ofBucket' | 'appDagboard' | 'storedDagboard' | 'checkWritable' | 'prunePinned'>;

export class ObjectStoreService {
  private readonly store: ObjectStore;
  private readonly sources?: SourceStores;
  private readonly align?: AlignOnSave;
  private readonly recordLock?: RecordLock;

  /**
   * Over the workspace's `store`, and the `sources` the user added, if any. `align` aligns a
   * workspace dagboard's git libraries as it's saved, and `recordLock` records the lock's state in
   * its history, where the workspace's libraries are updated across its dagboards.
   */
  constructor(store: ObjectStore, sources?: SourceStores, align?: AlignOnSave, recordLock?: RecordLock) {
    this.store = store;
    this.sources = sources;
    this.align = align;
    this.recordLock = recordLock;
  }

  /** The gateway methods served, `<pkg.Service>/<Method>`, each from a request body to its answer. */
  methods(): GatewayMethods {
    return {
      [`${SERVICE}/ListObjects`]: (body) => this.listObjects(body),
      [`${SERVICE}/GetMetadata`]: (body) => this.getMetadata(body),
      [`${SERVICE}/GetObject`]: (body) => this.getObject(body),
      [`${SERVICE}/PutObject`]: (body) => this.putObject(body),
      [`${SERVICE}/DeleteObject`]: (body) => this.deleteObject(body),
    };
  }

  /** ListObjectsRequest → ObjectsMetadata. sos ignores whitelisted_tags, and there are no other users' buckets to include. */
  async listObjects(body: unknown): Promise<ObjectsMetadataJson> {
    const req = JsonFields.of(body, 'ListObjectsRequest');
    const bucket = req.message('bucket');
    if (bucket === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'Missing ObjectRef');
    }
    const name = bucket.string('name');
    // Every bucket's: the workspace's, and each source's the app can read now
    const sources = name === ALL_BUCKETS && this.sources !== undefined ? [this.sources.browser, ...(await this.sources.readable())] : [await this.source(name, bucket.string('org'))];
    const items: ObjectsMetadataJson['items'] = [];
    for (const source of sources) {
      const objects = await source.store.list(bucket.string('object_type'), req.string('regex_pattern'));
      const named = source.browser ? PRIVATE_BUCKET : source.namespace;
      items.push(...objects.map(({ id, metadata }) => ({ name: id, value: metadata, bucket: named, org: ROOT_ORG })));
    }
    return { items };
  }

  /** ObjectRef → ObjectMetadata. */
  async getMetadata(body: unknown): Promise<ObjectMetadataJson> {
    const { type, id, bucket, org } = objectRef(JsonFields.of(body, 'ObjectRef'));
    return (await this.source(bucket, org)).store.metadata(type, id);
  }

  /** ObjectRequest → ObjectResponse, without the object when previous_hash is its hash. sos has no fallback buckets. */
  async getObject(body: unknown): Promise<ObjectResponseJson> {
    const req = JsonFields.of(body, 'ObjectRequest');
    const ref = req.message('object_ref');
    if (ref === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'Missing ObjectRef');
    }
    const { type, id, bucket, org } = objectRef(ref);
    const source = await this.source(bucket, org);
    const { metadata, object } = await source.store.get(type, id, req.bytes('previous_hash'));
    // sos answers with the bucket the request named
    return { bucket, metadata, object: type === DAGBOARD && this.sources ? this.sources.appDagboard(source, object) : object, tags: [] };
  }

  /** ObjectSaveRequest → ObjectMetadata. A dagboard's snapshot is deleted, and the git libraries' commits no dagboard pins now dropped. */
  async putObject(body: unknown): Promise<ObjectMetadataJson> {
    const req = JsonFields.of(body, 'ObjectSaveRequest');
    const bucket = req.message('bucket');
    if (bucket === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'Missing Bucket');
    }
    const type = bucket.string('object_type');
    const id = req.string('object_id');
    const source = await this.source(bucket.string('name'), bucket.string('org'));
    let object = req.value('object');
    if (type === DAGBOARD && this.sources !== undefined) {
      await this.sources.checkWritable(source);
      object = await this.sources.storedDagboard(source, objectId(id), object === undefined ? undefined : readAny(object).json);
      if (source.browser && this.align !== undefined) {
        object = await this.align(objectId(id), object);
      }
    }
    const moves = type === DAGBOARD && source.browser && (await this.movesLock(source.store, id, object));
    if (moves) {
      await this.recordLock!();
    }
    const saved = await source.store.save({
      type,
      id,
      object,
      schemaVersion: req.string('schema_version'),
      parentHash: req.bytes('parent_hash'),
      searchMetadata: searchMetadata(req.message('search_metadata')),
      disallowOverwrite: req.bool('disallow_overwrite'),
    }, snapshotOf(type, objectId(id)));
    if (moves) {
      await this.recordLock!();
    }
    if (type === DAGBOARD) {
      await this.prunePinned();
    }
    return saved;
  }

  /**
   * ObjectRef → google.protobuf.Empty. A dagboard's snapshot, picture and library are deleted, its
   * source forgotten, and the git libraries' commits no dagboard pins now dropped.
   */
  async deleteObject(body: unknown): Promise<JsonObject> {
    const { type, id, bucket, org } = objectRef(JsonFields.of(body, 'ObjectRef'));
    const source = await this.source(bucket, org);
    if (type === DAGBOARD) {
      await this.sources?.checkWritable(source);
    }
    const moves = type === DAGBOARD && source.browser && (await this.movesLock(source.store, id, undefined));
    if (moves) {
      await this.recordLock!();
    }
    await source.store.delete(type, id, type === DAGBOARD ? [...snapshotOf(type, id), previewKey(id), builtWithKey(id)] : []);
    if (moves) {
      await this.recordLock!();
    }
    if (type === DAGBOARD && source.browser) {
      await forgetSource(source.store, objectId(id));
    }
    if (type === DAGBOARD) {
      await this.prunePinned();
    }
    return {};
  }

  // Whether the workspace's dagboard `id`, saved as `object`, or deleted where it's undefined, pins
  // other git libraries' commits than it did, so the lock's state may move
  private async movesLock(store: ObjectStore, id: string, object: JsonValue | undefined): Promise<boolean> {
    if (this.recordLock === undefined) {
      return false;
    }
    let stored: JsonObject | null = null;
    try {
      ({ object: stored } = await store.get(DAGBOARD, id));
    } catch (err) {
      if (!(err instanceof RpcError && err.code === Code.NOT_FOUND)) {
        throw err;
      }
    }
    const before = [...pinsOf(stored)].sort().join('\n');
    const after = [...pinsOf(object !== null && typeof object === 'object' && !Array.isArray(object) ? object : null)].sort().join('\n');
    return before !== after;
  }

  // Drops the pinned commits no dagboard needs, which never fails the call that changed the dagboards
  private async prunePinned(): Promise<void> {
    await this.sources?.prunePinned().catch(() => {});
  }

  // The source an org's bucket names (Sources.ofBucket): the workspace's store when there are no sources
  private source(bucket: string, org: string): Promise<Pick<OpenSource, 'browser' | 'namespace' | 'store'>> {
    return this.sources?.ofBucket(bucket, org) ?? Promise.resolve({ browser: true, namespace: PRIVATE_BUCKET, store: this.store });
  }
}

// What saving or deleting the object deletes with it: a dagboard's snapshot
function snapshotOf(type: string, id: string): ObjectKey[] {
  return type === DAGBOARD ? [{ type: SNAPSHOT, id }] : [];
}

// An ObjectRef's type and id, and the org and bucket it names, with sos's errors
// (handler.go:getIdFromRef)
function objectRef(ref: JsonFields): { type: string; id: string; bucket: string; org: string } {
  const bucket = ref.message('bucket');
  if (bucket === undefined) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'Missing Bucket');
  }
  const union = ref.message('ref');
  if (union?.value('object_id') !== undefined) {
    return { type: bucket.string('object_type'), id: union.string('object_id'), bucket: bucket.string('name'), org: bucket.string('org') };
  }
  if (union?.value('hash') !== undefined) {
    throw new RpcError(Code.UNIMPLEMENTED, 'Cannot retrieve objects by hash yet');
  }
  throw new RpcError(Code.INVALID_ARGUMENT, 'Invalid ObjectRef');
}

// SearchMetadata, with both maps, as sos stores and writes it
function searchMetadata(fields: JsonFields | undefined): SearchMetadataJson | null {
  if (fields === undefined) {
    return null;
  }
  const map = (name: string): Record<string, JsonValue> => {
    const json = fields.value(name) ?? {};
    if (typeof json !== 'object' || Array.isArray(json)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `SearchMetadata.${name} must be a JSON object`);
    }
    return json;
  };
  const singleValue: Record<string, string> = {};
  for (const [key, value] of Object.entries(map('single_value'))) {
    if (typeof value !== 'string') {
      throw new RpcError(Code.INVALID_ARGUMENT, `SearchMetadata.single_value.${key} must be a string`);
    }
    singleValue[key] = value;
  }
  const multiValue: Record<string, { items: string[] }> = {};
  for (const [key, value] of Object.entries(map('multi_value'))) {
    multiValue[key] = { items: readMessage(StringArraySchema, value).items };
  }
  return { singleValue, multiValue };
}
