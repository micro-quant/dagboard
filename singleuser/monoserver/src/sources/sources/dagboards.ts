// The sources (sources.ts) and their dagboards: a dagboard as the app sees it and as its source
// stores it, the check that a source may be written, a dagboard's copy or move into another source,
// and where one lives for Share's link.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { originName, type BundleOrigin } from '@microquant/contracts/bundles';
import { gitReference, gitReferenceText } from '@microquant/contracts/dgb';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { ShareCheck } from '@microquant/contracts/storage';
import {
  BROWSER_BUCKET, sourceOfBrick, type CopyDagboardRequest, type CopyDagboardResponse, type LibraryVersionChoice, type PinnedBrick,
} from '@microquant/contracts/sources';
import { forgetSource, readStoredSources, sourcesWrite } from '../../bundles/sources.ts';
import { isObject } from '../../json.ts';
import type { ObjectKey, ObjectStore, SaveRequest } from '../../store/object-store.ts';
import { CopyPlan } from '../copy-plan.ts';
import type { SourceRecord } from '../driver.ts';
import { brickIdsOf, mapBricks, mapEveryBrick, ownBricks } from '../dagboard-bricks.ts';
import { readPinOf } from '../pinned.ts';
import { crossSource, ownBricksStay, readOnly, untrustedCopy } from '../refusals.ts';
import { BROWSER_TITLE, DAGBOARD, type OpenSource, type SourcesContext } from './context.ts';
import type { SourcePins } from './pins.ts';

/** A dagboard's snapshot, under its id, its picture and the library it was built with, which a copy carries with it. */
const SNAPSHOT = 'mq.dag.DagResults';
const previewKey = (id: string): ObjectKey => ({ type: 'google.protobuf.Struct', id: `preview/${id}` });
const builtWithKey = (id: string): ObjectKey => ({ type: 'google.protobuf.Struct', id: `built-with/${id}` });
/** The objects kept beside a dagboard, under its id, which a copy carries and a move deletes with it. */
const besideDagboard = (id: string): ObjectKey[] => [{ type: SNAPSHOT, id }, previewKey(id), builtWithKey(id)];

/**
 * A dagboard copied into the workspace, in the gateway's JSON, aligned on the workspace's versions
 * of its git libraries, where it passes their checks beside `saved`, the results it carries: the
 * libraries whose check failed are its choices (LibraryUpdates.align()).
 */
export type AlignCopy = (object: JsonObject, saved: JsonObject | null | undefined) => Promise<{ object: JsonObject; choices: LibraryVersionChoice[] }>;

/** The dagboards of the sources, for Sources. */
export class SourceDagboards {
  private readonly ctx: SourcesContext;
  private readonly pins: SourcePins;

  constructor(ctx: SourcesContext, pins: SourcePins) {
    this.ctx = ctx;
    this.pins = pins;
  }

  async share(bucket: string, dagboard: string): Promise<ShareCheck> {
    const title = this.ctx.defaults?.title(bucket);
    if (title !== undefined) {
      throw noShare(title);
    }
    const records = await this.ctx.added();
    const record = records[this.ctx.indexOf(records, bucket)];
    const connection = await this.ctx.connections.readableConnection(record);
    if (connection.share === undefined) {
      throw noShare(record.title);
    }
    return connection.share(dagboard);
  }

  async checkWritable(source: OpenSource): Promise<void> {
    if (source.browser) {
      return;
    }
    if (source.pinned === true) {
      throw readOnly(source.namespace, `${source.namespace} is a git library's commit, which never changes: pin another of its commits to change what a dagboard runs`);
    }
    const title = this.ctx.defaults?.title(source.namespace);
    if (title !== undefined) {
      throw readOnly(source.namespace, `${title} is one of the app's default sources, which are read-only: save a copy to a source the app may write to`);
    }
    const records = await this.ctx.added();
    const record = records[this.ctx.indexOf(records, source.namespace)];
    const { access, status } = await this.ctx.foundAccess(record);
    if (access === 'read-only') {
      throw readOnly(record.namespace, `${record.title} is read-only: save a copy to a source the app may write to`);
    }
    if (!status.writable) {
      throw readOnly(record.namespace, `The app may no longer write to ${record.title}: allow it again, or save a copy to another source`);
    }
  }

  appDagboard(source: OpenSource, object: JsonObject | null): JsonObject | null {
    if (object === null) {
      return object;
    }
    const own = source.browser
      ? object
      : mapBricks(object, (id) => (id.startsWith(`${BROWSER_BUCKET}/`) ? this.ctx.brickId(source, id.slice(BROWSER_BUCKET.length + 1)) : id));
    const forms = this.ctx.libraryIds;
    return forms === undefined ? own : mapEveryBrick(own, (id) => forms.short(id));
  }

  async storedDagboard(source: OpenSource, title: string, given: JsonValue | undefined): Promise<JsonValue | undefined> {
    if (!isObject(given)) {
      return given;
    }
    // The libraries' bricks the app names short are stored by their stored ids, which are never a source's
    const forms = this.ctx.libraryIds;
    const object = forms === undefined ? given : mapEveryBrick(given, (id) => forms.stored(id));
    const records = await this.ctx.added();
    const { toPin, pinnedAt, others } = otherSourcesBricks(object, records, source.namespace);
    if (others.length > 0) {
      const where = source.browser ? BROWSER_TITLE : await this.ctx.title(source.namespace);
      throw crossSource(title, source.namespace, where, [...new Set(others)].sort());
    }
    // A brick added from a git source takes the commit of its library the workspace runs, where
    // that commit has it, and otherwise the commit the source is at, which the workspace keeps
    const commits = new Map<string, string>();
    const sourceCommits = new Map<string, string>();
    for (const [namespace, { record, paths }] of toPin) {
      const inDagboard = [...pinnedAt.values()].filter((pinned) => pinned.record.namespace === namespace).map(({ commit }) => commit);
      const inUse = await this.pins.workspaceCommit(record, inDagboard);
      for (const path of paths) {
        let commit = inUse !== undefined && (await this.pins.hasBrick(namespace, inUse, path)) ? inUse : sourceCommits.get(namespace);
        if (commit === undefined) {
          commit = (await this.pins.keepAt(record))!;
          sourceCommits.set(namespace, commit);
        }
        commits.set(`${namespace}/${path}`, commit);
      }
    }
    // A commit it pins that a source is at is kept too, as one its bricks were picked at
    for (const { record, commit } of pinnedAt.values()) {
      if (sourceCommits.get(record.namespace) !== commit && (await readPinOf(this.ctx.browser.store, record.namespace, commit)) === undefined) {
        // Never in the way of the save
        await this.pins.keepAt(record, commit).catch(() => undefined);
      }
    }
    const namespaces = records.map(({ namespace }) => namespace);
    return mapBricks(object, (id) => {
      const of = gitReference(id) === undefined ? sourceOfBrick(id, namespaces) : undefined;
      if (of === undefined) {
        return id;
      }
      if (of.namespace !== source.namespace) {
        return gitReferenceText({ repo: of.namespace, commit: commits.get(`${of.namespace}/${of.path}`)!, path: of.path });
      }
      return `${BROWSER_BUCKET}/${of.path}`;
    });
  }

  async copyDagboard({ from, id, to, move = false, dryRun = false, trust = false, align = false }: CopyDagboardRequest, aligned?: AlignCopy): Promise<CopyDagboardResponse> {
    const source = await this.ctx.open(from);
    const target = await this.ctx.open(to);
    if (source.namespace === target.namespace) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(id)} is in ${to} already`);
    }
    await this.checkWritable(target);
    if (move) {
      await this.checkWritable(source);
    }
    const { object, metadata } = await source.store.get(DAGBOARD, id);
    const own = ownBricks(object);
    const git = source.origin?.kind === 'git' && source.pinned !== true ? source.origin : undefined;
    if (own.length > 0 && git === undefined) {
      const bricks = own.map((name) => this.ctx.brickId(source, name)).sort();
      throw ownBricksStay(id, await this.ctx.title(source.namespace), bricks);
    }
    if (!dryRun && !trust && source.untrusted === true) {
      throw untrustedCopy(source.namespace, await this.ctx.title(source.namespace));
    }
    if (await has(target.store, DAGBOARD, id)) {
      throw new RpcError(Code.ALREADY_EXISTS, `${await this.ctx.title(to)} has a dagboard called ${JSON.stringify(id)} already`);
    }
    const plan = new CopyPlan(this.ctx, target);
    // Each own brick by the reference that pins it, at the commit the source is at, which a dry run keeps nothing for
    const pinned: PinnedBrick[] = [];
    const references = new Map<string, string>();
    for (const name of own) {
      const brick = this.ctx.brickId(source, name);
      await plan.dataOf(source, name);
      const reference = dryRun ? gitReferenceText({ repo: source.namespace, commit: git!.commit, path: name }) : (await this.pins.pinnedReference(brick))!;
      pinned.push({ from: brick, to: reference });
      references.set(`${BROWSER_BUCKET}/${name}`, reference);
    }
    await plan.named(source, JSON.stringify(object), object);
    if (!dryRun) {
      await plan.check();
      let copied = object === null ? object : mapBricks(object, (brick) => references.get(brick) ?? brick);
      // Into the workspace, on its versions of the git libraries, or nothing, for the user's choice
      if (align && target.browser && aligned !== undefined && copied !== null) {
        const snapshot = await source.store.get(SNAPSHOT, id).then(({ object: results }) => results, () => undefined);
        const { object: moved, choices } = await aligned(copied, snapshot);
        if (choices.length > 0) {
          return { id, pinned, data: plan.data, choices };
        }
        copied = moved;
      }
      const save: SaveRequest[] = [{
        type: DAGBOARD, id, object: copied ?? undefined, schemaVersion: metadata.schemaVersion, searchMetadata: metadata.searchMetadata,
        disallowOverwrite: true,
      }, ...(await savesBeside(source.store, id))];
      const writes = plan.writes();
      const record = source.origin === undefined ? { save: [], delete: [] } : await this.copiedSource(target, id, source.origin);
      await target.store.write({ save: [...save, ...record.save], data: writes.data, delete: record.delete });
      if (move) {
        await source.store.delete(DAGBOARD, id, besideDagboard(id));
        if (source.browser) {
          await forgetSource(source.store, id);
        }
      }
    }
    return { id, pinned, data: plan.data };
  }

  // The write that records where a dagboard copied out of an untrusted source came from, which the
  // user trusted, as an import from there records it. It carries none of the source's bricks
  private async copiedSource(target: OpenSource, id: string, origin: BundleOrigin): Promise<ReturnType<typeof sourcesWrite>> {
    const sources = await readStoredSources(target.store);
    sources.set(id, { file: originName(origin), origin, trusted: this.ctx.now().toISOString(), bricks: {} });
    return sourcesWrite(sources);
  }
}

async function has(store: ObjectStore, type: string, id: string): Promise<boolean> {
  try {
    await store.metadata(type, id);
    return true;
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
      return false;
    }
    throw err;
  }
}

// The saves of the objects a store keeps beside a dagboard, which a copy of it carries
async function savesBeside(store: ObjectStore, id: string): Promise<SaveRequest[]> {
  const save: SaveRequest[] = [];
  for (const key of besideDagboard(id)) {
    const kept = await store.get(key.type, key.id).catch(() => undefined);
    if (kept !== undefined) {
      save.push({ type: key.type, id: key.id, object: kept.object ?? undefined, schemaVersion: kept.metadata.schemaVersion });
    }
  }
  return save;
}

/**
 * The bricks of a dagboard saved into the source `namespace` that are other sources' the user
 * added: the git sources whose bricks it uses, to pin, by namespace, with those bricks' module
 * paths; the git sources at a commit it pins already, by `<namespace>@<commit>`; and the ids of
 * other plain-file sources' bricks, which it can't use.
 */
function otherSourcesBricks(object: JsonObject, records: SourceRecord[], namespace: string): {
  toPin: Map<string, { record: SourceRecord; paths: Set<string> }>; pinnedAt: Map<string, { record: SourceRecord; commit: string }>; others: string[];
} {
  const namespaces = records.map((record) => record.namespace);
  const toPin = new Map<string, { record: SourceRecord; paths: Set<string> }>();
  const pinnedAt = new Map<string, { record: SourceRecord; commit: string }>();
  const others: string[] = [];
  for (const id of brickIdsOf(object)) {
    const git = gitReference(id);
    const gitSource = git === undefined ? undefined : records.find((record) => record.namespace === git.repo.toLowerCase() && record.kind === 'git');
    if (git !== undefined && gitSource !== undefined) {
      pinnedAt.set(`${gitSource.namespace}@${git.commit}`, { record: gitSource, commit: git.commit });
    }
    const of = git === undefined ? sourceOfBrick(id, namespaces) : undefined;
    if (of !== undefined && of.namespace !== namespace) {
      const record = records.find((other) => other.namespace === of.namespace);
      if (record?.kind === 'git') {
        const pinning = toPin.get(of.namespace) ?? { record, paths: new Set<string>() };
        pinning.paths.add(of.path);
        toPin.set(of.namespace, pinning);
      } else {
        others.push(id);
      }
    }
  }
  return { toPin, pinnedAt, others };
}

// FAILED_PRECONDITION: a link to a dagboard of the source called `title`, whose place a link can't name
const noShare = (title: string): RpcError =>
  new RpcError(Code.FAILED_PRECONDITION, `Share has no link to ${title}'s dagboards: copy one into the workspace to share it`);
