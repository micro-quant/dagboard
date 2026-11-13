// The workspace's bundles (workspace.ts): where dagboards from outside came from, trusting them again, and updating them from their source.

import { originName, type BundleOrigin, type DagboardSource, type SourceUpdate } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { widgetFilesSha256 } from '@microquant/contracts/widget-packages';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';
import type { ObjectKey, SaveRequest } from '../../store/object-store.ts';
import { DAGBOARD } from '../../store/service.ts';
import { listed, widgetKey, widgetObject } from '../../widgets/installed.ts';
import { unifiedDiff } from '../diff.ts';
import { compare, sha256, unzip } from '../files.ts';
import type { BundleDagboard, BundleFunction } from '../format.ts';
import { libraryVersion } from '../library-note.ts';
import { brickPath, dgbPath, fromTopFolder, repoBrickIds, ownWidgetFolder, WORKSPACE_LIBRARY, workspaceBrickName } from '../repo.ts';
import { codeHash, dagboardSource, readOrigin, readStoredSources, sourcesWrite, type SourcePin, type Sources } from '../sources.ts';
import {
  BundlesContext, type BundleHashes, type Change, dagboardHash, dagboardWrite, dgbText, pick, pinOf, type ReadBundle, sourceHashes, sourceOf, stored,
  topModules, widgetChanges, widgetsOf, workspaceBricks,
} from './context.ts';

// What an update compares the source's files with: the bundle read from the source, what the
// source had when the user trusted each of the dagboards it updates, the library the bundle's
// bricks are in, and the hashes of the bundle's files
interface UpdateBase {
  bundle: ReadBundle;
  pins: SourcePin[];
  library: string;
  pinned: BundleHashes;
}

/** Sources and updates of dagboards from outside, for WorkspaceBundles. */
export class SourceUpdates {
  private readonly ctx: BundlesContext;

  constructor(ctx: BundlesContext) {
    this.ctx = ctx;
  }

  async source(dagboardId: string): Promise<DagboardSource | null> {
    const sources = await readStoredSources(this.ctx.store);
    const record = sources.get(dagboardId);
    const dagboard = record && (await this.ctx.stored(DagboardSchema, DAGBOARD, dagboardId));
    if (record === undefined || dagboard === undefined) {
      return null;
    }
    return sourceOf(dagboardId, record, dagboard, sources, await this.ctx.brickHashes(), await this.ctx.widgetHashes());
  }

  async trust(dagboardId: string): Promise<DagboardSource> {
    const sources = await readStoredSources(this.ctx.store);
    const record = sources.get(dagboardId);
    const dagboard = record && (await this.ctx.stored(DagboardSchema, DAGBOARD, dagboardId));
    if (record === undefined || dagboard === undefined) {
      throw new RpcError(Code.NOT_FOUND, `the dagboard ${JSON.stringify(dagboardId)} didn't come from outside the app`);
    }
    const trusted = {
      ...record, trusted: this.ctx.now().toISOString(), bricks: pick(await this.ctx.brickHashes(), workspaceBricks(dagboard)),
      ...widgetsOf(await this.ctx.widgetHashes(), dagboard),
    };
    sources.set(dagboardId, trusted);
    await this.ctx.store.write(sourcesWrite(sources));
    return dagboardSource(dagboardId, trusted, []);
  }

  async listSources(): Promise<DagboardSource[]> {
    const sources = await readStoredSources(this.ctx.store);
    if (sources.size === 0) {
      return [];
    }
    const hashes = await this.ctx.brickHashes();
    const types = await this.ctx.widgetHashes();
    const list: DagboardSource[] = [];
    for (const { id, object } of await this.ctx.store.list(DAGBOARD)) {
      const record = sources.get(id);
      const dagboard = record && stored(DagboardSchema, DAGBOARD, object);
      if (record !== undefined && dagboard !== undefined) {
        list.push(sourceOf(id, record, dagboard, sources, hashes, types));
      }
    }
    return list.sort((a, b) => compare(a.dagboard, b.dagboard));
  }

  async update(dagboardIds: string[], bytes: Uint8Array, origin: BundleOrigin, { untrusted = false }: { untrusted?: boolean } = {}): Promise<SourceUpdate> {
    if (!readOrigin(origin)) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'origin must be where the source was read');
    }
    if (dagboardIds.length === 0) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'name the dagboards to update');
    }
    const bundle = await this.ctx.read(fromTopFolder(unzip(bytes)));
    const sources = await readStoredSources(this.ctx.store);
    const own = new Map<string, BundleDagboard>();
    for (const id of new Set(dagboardIds)) {
      const dagboard = sources.has(id) ? await this.ownDagboard(id) : undefined;
      if (dagboard === undefined) {
        throw new RpcError(Code.NOT_FOUND, `the dagboard ${JSON.stringify(id)} didn't come from outside the app`);
      }
      own.set(id, dagboard);
    }
    const pins = [...own.keys()].map((id) => sources.get(id)!).map(({ pin, bricks }) => pin ?? { bricks, dagboard: '', data: {} });
    const library = bundle.library ?? WORKSPACE_LIBRARY;
    const ids = repoBrickIds(library, this.ctx.appLibraries());
    const base: UpdateBase = { bundle, pins, library, pinned: await sourceHashes(bundle) };
    const { dagboards, updated } = await this.changedDagboards(base, own, sources, ids);
    const bricks = await this.changedBricks(base, updated);
    const data = await this.changedData(base);
    const widgets = await this.changedWidgets(base);

    // Each of the widgets' files as a file of its own
    const widgetFiles = widgets.flatMap(({ files = [], ...change }) => files.map((file) => ({ ...change, ...file })))
      .sort((a, b) => compare(a.path, b.path));
    const answer: SourceUpdate = {
      origin,
      files: [...bricks, ...dagboards, ...data, ...widgetFiles].map(({ path, kind, id, change, kept, text, diff, refused }) => ({
        path, kind, id, change, kept, ...(text !== undefined && { text }), ...(diff !== undefined && { diff }), ...(refused !== undefined && { refused }),
      })),
      modules: topModules(bundle.functions.map(({ id }) => brickPath(library, workspaceBrickName(id)))),
    };
    if (!untrusted) {
      await this.write(base, [...bricks, ...dagboards, ...data, ...widgets], updated, sources, origin);
    }
    return answer;
  }

  // The dagboards the source changed since the user trusted it, and each dagboard named as the
  // workspace has it once updated: the source's version, unless the workspace changed it too
  private async changedDagboards(
    { bundle }: UpdateBase, own: ReadonlyMap<string, BundleDagboard>, sources: Sources, ids: ReturnType<typeof repoBrickIds>,
  ): Promise<{ dagboards: Change[]; updated: Map<string, Dagboard> }> {
    const dagboards: Change[] = [];
    const updated = new Map<string, Dagboard>();
    for (const [id, ours] of own) {
      const theirs = bundle.dagboards.find((it) => it.id === id);
      const path = dgbPath(id);
      if (theirs === undefined) {
        dagboards.push({ path, kind: 'dagboard', id, change: 'removed', kept: true });
        updated.set(id, ours.dagboard);
        continue;
      }
      const [ourHash, theirHash] = await Promise.all([dagboardHash(ours), dagboardHash(theirs)]);
      const base = sources.get(id)!.pin?.dagboard;
      if (ourHash === theirHash || theirHash === base) {
        updated.set(id, ours.dagboard);
        continue;
      }
      const kept = ourHash !== base;
      const text = dgbText(theirs, ids);
      dagboards.push({ path, kind: 'dagboard', id, change: 'changed', kept, text, diff: unifiedDiff(path, dgbText(ours, ids), text), ...(!kept && { dagboard: theirs }) });
      updated.set(id, kept ? ours.dagboard : theirs.dagboard);
    }
    return { dagboards, updated };
  }

  // The source's bricks that the updated dagboards use and the source changed since the user trusted it
  private async changedBricks({ bundle, pins, pinned, library }: UpdateBase, updated: ReadonlyMap<string, Dagboard>): Promise<Change[]> {
    const workspaceCode = new Map((await this.ctx.registry.temporaryBricks()).map(({ functionId, info }) => [functionId, info.code]));
    const bricks: Change[] = [];
    for (const name of [...new Set([...updated.values()].flatMap(workspaceBricks))].sort(compare)) {
      const id = `_private/${name}`;
      const theirs = bundle.functions.find((it) => it.id === id);
      const ours = workspaceCode.get(id);
      if (theirs === undefined || ours === theirs.info.code) {
        continue;
      }
      const bases = new Set(pins.map((pin) => pin.bricks[name]));
      if (ours !== undefined && bases.has(pinned.bricks.get(name)!)) {
        continue;
      }
      const kept = ours !== undefined && !bases.has(await codeHash(ours));
      const path = brickPath(library, name);
      bricks.push({
        path, kind: 'brick', id, change: ours === undefined ? 'added' : 'changed', kept, text: theirs.info.code,
        diff: unifiedDiff(path, ours, theirs.info.code), ...(!kept && { brick: theirs }),
      });
    }
    return bricks;
  }

  // The source's data files that it changed since the user trusted it
  private async changedData({ bundle, pins, pinned }: UpdateBase): Promise<Change[]> {
    const workspaceData = new Map(await Promise.all((await this.ctx.store.dataFiles()).map(async ({ path, bytes }) => [path, await sha256(bytes)] as const)));
    const data: Change[] = [];
    for (const file of [...bundle.data].sort((a, b) => compare(a.path, b.path))) {
      const ours = workspaceData.get(file.path);
      const theirs = pinned.data.get(file.path)!;
      const bases = new Set(pins.map((pin) => pin.data[file.path]));
      if (ours === theirs || (ours !== undefined && bases.has(theirs))) {
        continue;
      }
      const kept = ours !== undefined && !bases.has(ours);
      data.push({ path: `data/${file.path}`, kind: 'data', id: file.path, change: ours === undefined ? 'added' : 'changed', kept, ...(!kept && { data: file }) });
    }
    return data;
  }

  // The source's widgets, by the SHA-256 of their files: those the source changed since the
  // user trusted it, so a widget the user removed, or one that wasn't installed then, stays out. A
  // pin from before then has the package file's SHA-256, which counts too. Each lists the files it
  // changes, as their diffs, and one whose widget's type another widget has is refused
  private async changedWidgets({ bundle, pins }: UpdateBase): Promise<Change[]> {
    const installed = new Map(await Promise.all((await this.ctx.widgets.stored()).map(async (stored) => [stored.record.name, await listed(stored)] as const)));
    const widgets: Change[] = [];
    for (const widget of [...bundle.widgets].sort((a, b) => compare(a.pin.name, b.pin.name))) {
      const { name } = widget.pin;
      const theirs = await widgetFilesSha256(widget.pkg);
      const mine = installed.get(name);
      const ours = mine === undefined ? undefined : mine.pkg === undefined ? mine.record.sha256 : await widgetFilesSha256(mine.pkg);
      const bases = new Set(pins.map((pin) => pin.widgets?.[name]));
      if (ours === theirs || bases.has(theirs) || bases.has(widget.pin.sha256)) {
        continue;
      }
      const kept = ours !== undefined && !bases.has(ours) && !bases.has(mine!.record.sha256);
      const files = widgetChanges(installed.get(name)?.pkg, widget.pkg);
      const path = ownWidgetFolder(widget.pkg.manifest.widget.subType);
      widgets.push({ path, kind: 'widget', id: name, change: ours === undefined ? 'added' : 'changed', kept, files, ...(!kept && { widget }) });
    }
    // Those it takes whose widget's type another widget has, which the packages it keeps count among
    const taking = widgets.flatMap(({ widget }) => widget ?? []);
    const refused = new Map(taking.length === 0 ? [] : (await this.ctx.bundleWidgets({ ...bundle, widgets: taking }, await this.ctx.existing()))
      .flatMap(({ name, refused }) => (refused === undefined ? [] : [[name, refused] as const])));
    for (const change of widgets) {
      const reason = refused.get(change.id);
      if (reason !== undefined) {
        change.refused = reason;
        delete change.widget;
      }
    }
    return widgets;
  }

  // Writes what the update takes, in one write: the changes the workspace didn't keep, and each
  // updated dagboard's source, trusted now, with the source's pin where the source still has it
  private async write(
    { bundle, pinned }: UpdateBase, changes: readonly Change[], updated: ReadonlyMap<string, Dagboard>, sources: Sources, origin: BundleOrigin,
  ): Promise<void> {
    const save: SaveRequest[] = [];
    const deletes: ObjectKey[] = [];
    const written: BundleFunction[] = [];
    const installing = this.ctx.now().toISOString();
    for (const { dagboard, brick, widget } of changes) {
      if (widget !== undefined) {
        // Never the workspace's own, as import() has it for a source
        const { pin, size, file, ref } = widget;
        const record = { ...pin, size, source: originName(origin), installed: installing, ...(ref !== undefined && { ref }) };
        save.push({ ...widgetKey(pin.name), object: widgetObject({ record, file }) });
      }
      if (dagboard !== undefined) {
        const write = dagboardWrite(dagboard, libraryVersion(bundle.runtimes));
        save.push(...write.save);
        deletes.push(...write.delete);
      }
      if (brick !== undefined) {
        const info = brick.info.metadata === undefined ? await this.ctx.withMetadata(brick.id, brick.info, bundle.library) : brick.info;
        save.push(this.ctx.registry.temporarySave(brick.id, info, false));
        written.push({ id: brick.id, info });
      }
    }
    const hashes = await this.ctx.brickHashes(written);
    const types = await this.ctx.widgetHashes(changes.flatMap(({ widget }) => (widget === undefined ? [] : [widget.pkg])));
    const trusted = this.ctx.now().toISOString();
    for (const [id, dagboard] of updated) {
      const record = sources.get(id)!;
      const theirs = bundle.dagboards.find((it) => it.id === id);
      sources.set(id, theirs === undefined
        // The source no longer has it: it keeps its origin and pin, and trusts the bricks and widgets it shares with the others
        ? {
          file: record.file, ...(record.origin && { origin: record.origin }), trusted, bricks: pick(hashes, workspaceBricks(dagboard)),
          ...widgetsOf(types, dagboard), ...(record.pin && { pin: record.pin }),
        }
        : {
          file: originName(origin), origin, trusted, bricks: pick(hashes, workspaceBricks(dagboard)), ...widgetsOf(types, dagboard),
          pin: await pinOf(theirs, pinned),
        });
    }
    const sourcesWritten = sourcesWrite(sources);
    await this.ctx.store.write({
      save: [...save, ...sourcesWritten.save], delete: [...deletes, ...sourcesWritten.delete], data: changes.flatMap(({ data }) => data ?? []),
    });
  }

  // A dagboard of the workspace, with its search metadata, or undefined when it isn't there
  private async ownDagboard(id: string): Promise<BundleDagboard | undefined> {
    try {
      const { object, metadata } = await this.ctx.store.get(DAGBOARD, id);
      const dagboard = stored(DagboardSchema, DAGBOARD, object);
      return dagboard && { id, dagboard, searchMetadata: metadata.searchMetadata ?? null };
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        return undefined;
      }
      throw err;
    }
  }
}
