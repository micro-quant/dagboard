// The workspace's bundles (workspace.ts): previewing and importing a bundle.

import { toJson, type JsonObject } from '@bufbuild/protobuf';
import {
  originName, type BundleConflicts, type BundleIds, type BundleImport, type BundleOrigin, type BundlePreview, type BundleWidget,
  type UntrustedBundle, type UntrustedFile,
} from '@microquant/contracts/bundles';
import type { PinnedCommit } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isStoredLibraryBrick, libraryBrickForms } from '@microquant/contracts/sources';
import { DagResultsSchema, type DagResultsJson } from '@microquant/contracts/shared/dag';
import { DagboardSchema, type DagboardJson } from '@microquant/contracts/shared/dagboard';
import { RuntimeDescriptorSchema } from '@microquant/contracts/shared/runtime';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { messageOf } from '../../errors.ts';
import { toGatewayJson } from '../../protojson.ts';
import type { DataFile, ObjectKey, SaveRequest } from '../../store/object-store.ts';
import { mapEveryBrick } from '../../sources/dagboard-bricks.ts';
import { GitObjects } from '../../sources/git-objects.ts';
import { pinnedKey, pinObject, readPinOf } from '../../sources/pinned.ts';
import { widgetKey, widgetObject } from '../../widgets/installed.ts';
import { compare, unzip } from '../files.ts';
import { APPEARANCE, bricksOf, EDITION, FORMAT_VERSION, peekBundleFiles, settingsOf, USER_SETTINGS, type BundleHeader } from '../format.ts';
import {
  brickPath, decode, dgbPath, fromTopFolder, isRepo, layoutOf, modulePath, peekRepo, PINNED_PACK, READ_FORMAT, repoBrickIds, WORKSPACE_LIBRARY,
  workspaceBrickName,
} from '../repo.ts';
import { libraryVersion } from '../library-note.ts';
import { readOrigin, readStoredSources, sourcesWrite, type Sources } from '../sources.ts';
import {
  BundlesContext, carried, dagboardWrite, dgbText, type Existing, ids, type ImportOptions, libraryStyle, packAny, pick, pinOf, type ReadBundle, settingKey,
  sourceHashes, widgetsOf, widgetTexts, withDeviceSettings, withLibrary, withRuntime, workspaceBricks,
} from './context.ts';

// An import as its steps share it: the bundle read, what the workspace has before the import, how
// it meets what exists, and what the import chooses to write, step by step, for its one write: the
// ids it imports and skips, and the objects it saves and deletes, and the data files it writes
interface ImportRun {
  bundle: ReadBundle;
  existing: Existing;
  conflicts: BundleConflicts;
  imported: BundleIds;
  skipped: BundleIds;
  save: SaveRequest[];
  deletes: ObjectKey[];
  data: DataFile[];
  /**
   * Whether the import writes an id: a new one always, and one that exists unless skipping, with
   * how it's saved, or undefined when it's skipped. Lists it as imported or skipped.
   */
  write: (id: string, kind: keyof BundleIds, key?: string) => { disallowOverwrite: boolean } | undefined;
}

// Rejects an import's arguments that name no way to meet what exists, or no source
function checkImport(conflicts: BundleConflicts, source: ImportOptions['source']): void {
  if (conflicts !== 'replace' && conflicts !== 'skip') {
    throw new RpcError(Code.INVALID_ARGUMENT, 'conflicts must be "replace" or "skip"');
  }
  if (source !== undefined && (typeof source === 'string' ? source === '' : !readOrigin(source))) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'source must be the name of the file the bundle came from, or the origin of a source');
  }
}

// An import of `bundle` that writes nothing yet
function importRun(bundle: ReadBundle, existing: Existing, conflicts: BundleConflicts): ImportRun {
  const imported = ids();
  const skipped = ids();
  // When skipping, a new id must still be new as the import writes it: if another tab has saved
  // it meanwhile, nothing is written. A setting is found in `existing` by its key, and listed in
  // the answer by its type.
  const write = (id: string, kind: keyof BundleIds, key = id): { disallowOverwrite: boolean } | undefined => {
    if (existing[kind].has(key) && conflicts === 'skip') {
      (skipped[kind] ??= []).push(id);
      return undefined;
    }
    (imported[kind] ??= []).push(id);
    return { disallowOverwrite: conflicts === 'skip' };
  };
  return { bundle, existing, conflicts, imported, skipped, save: [], deletes: [], data: [], write };
}

// The bundle's dagboards the import writes, each with its snapshot and the library it was built with
function writeDagboards({ bundle, write, save, deletes }: ImportRun): void {
  const library = libraryVersion(bundle.runtimes);
  for (const dagboard of bundle.dagboards) {
    const how = write(dagboard.id, 'dagboards');
    if (how !== undefined) {
      const written = dagboardWrite(dagboard, library, how);
      save.push(...written.save);
      deletes.push(...written.delete);
    }
  }
}

// The bundle's data files the import writes
function writeData({ bundle, write, data }: ImportRun): void {
  for (const file of bundle.data) {
    if (write(file.path, 'data') !== undefined) {
      data.push(file);
    }
  }
}

/** Preview and import, for WorkspaceBundles. */
export class WorkspaceImport {
  private readonly ctx: BundlesContext;

  constructor(ctx: BundlesContext) {
    this.ctx = ctx;
  }

  async preview(bytes: Uint8Array): Promise<BundlePreview> {
    const files = fromTopFolder(unzip(bytes));
    const { backup = false, ...header }: BundleHeader & { backup?: boolean } = isRepo(files) ? peekRepo(files) : peekBundleFiles(files);
    const unreadable = {
      ...header, readable: false, backup: false, runtimes: [], dagboards: [], functions: [], data: [], settings: [], missingRuntimes: [], missingBricks: [],
    };
    if (header.formatVersion > (isRepo(files) ? READ_FORMAT : FORMAT_VERSION)) {
      return unreadable;
    }
    let bundle: ReadBundle;
    try {
      bundle = await this.ctx.read(files);
    } catch (err) {
      // A repo's dagboard file in a newer format than dgb/1
      if (err instanceof RpcError && err.code === Code.FAILED_PRECONDITION) {
        return unreadable;
      }
      throw err;
    }
    const existing = await this.ctx.existing();
    return {
      formatVersion: bundle.formatVersion,
      readable: true,
      edition: bundle.edition,
      build: bundle.build,
      backup: backup && bundle.edition === EDITION,
      runtimes: bundle.runtimes.map((runtime) => toJson(RuntimeDescriptorSchema, runtime)),
      dagboards: bundle.dagboards.map(({ id, searchMetadata, snapshot }) => ({
        id, searchMetadata, snapshot: snapshot !== undefined, exists: existing.dagboards.has(id),
      })),
      functions: bundle.functions.map(({ id }) => ({ id, exists: existing.functions.has(id) })),
      data: bundle.data.map(({ path }) => ({ path, exists: existing.data.has(path) })),
      settings: settingsOf(bundle.settings).map(({ type, id }) => ({ type, id, exists: existing.settings.has(settingKey(type, id)) })),
      ...(bundle.widgets.length > 0 && { widgets: await this.ctx.bundleWidgets(bundle, existing) }),
      ...(await this.ctx.missing(bundle, existing)),
    };
  }

  async import(bytes: Uint8Array, conflicts: BundleConflicts, { untrusted = false, source }: ImportOptions = {}): Promise<BundleImport> {
    checkImport(conflicts, source);
    const bundle = await this.ctx.read(fromTopFolder(unzip(bytes)));
    // The git libraries' commits it carries, checked again against their objects, and kept once
    // the user trusts them, which runs their code
    const pins = carried(bundle);
    const objects = new GitObjects(this.ctx.store, { now: this.ctx.now });
    const pinned = pins.length === 0 ? new Map() : await objects.unpack(bundle.pack!, pins, PINNED_PACK, { keep: !untrusted });
    const run = importRun(bundle, await this.ctx.existing(), conflicts);
    writeDagboards(run);
    await this.writeBricks(run, untrusted);
    writeData(run);
    // A bundle from outside brings what its trust dialog lists, and never the user settings and
    // appearance of whoever exported it: their language, their stars, the repo they push to, the
    // dagboards whose results they commit, and the app's look, its custom CSS included. The user's
    // own stay, or the app's defaults in a new workspace. A backup restores them.
    await this.writeSettings(run, untrusted || source !== undefined ? {} : bundle.settings);
    const widgets = await this.writeWidgets(run, source);
    const { imported, skipped } = run;
    const missing = await this.ctx.missing(bundle, run.existing);
    if (untrusted) {
      return { imported, skipped, ...missing, untrusted: { ...this.untrustedBundle(bundle, pinned), ...(widgets.length > 0 && { widgets }) } };
    }
    await this.trustPins(run, pins);
    await this.writeImport(run, source);
    return { imported, skipped, ...missing };
  }

  // The bundle's bricks the import writes: untrusted, each is checked as a save would check it,
  // with the runtime its metadata will have, and otherwise one without metadata has it read
  private async writeBricks({ bundle, write, save }: ImportRun, untrusted: boolean): Promise<void> {
    for (const { id, info } of bundle.functions) {
      const how = write(id, 'functions');
      if (how !== undefined) {
        const read = untrusted ? withRuntime(info, this.ctx.pythonRuntime()) : info.metadata === undefined ? await this.ctx.withMetadata(id, info, bundle.library) : info;
        save.push(this.ctx.registry.temporarySave(id, read, how.disallowOverwrite));
      }
    }
  }

  // The appearance and the user settings of `settings` the import writes. The user settings keep
  // the browser's own styles and the workspace's library where the workspace has them already
  private async writeSettings({ bundle, existing, write, save }: ImportRun, { user, appearance }: ReadBundle['settings']): Promise<void> {
    if (appearance !== undefined) {
      const how = write(APPEARANCE, 'settings', settingKey(APPEARANCE, appearance.id));
      if (how !== undefined) {
        save.push({ type: APPEARANCE, id: appearance.id, object: packAny(AppearanceSchema, APPEARANCE, appearance.appearance), ...how });
      }
    }
    if (user !== undefined) {
      const key = settingKey(USER_SETTINGS, user.id);
      const how = write(USER_SETTINGS, 'settings', key);
      if (how !== undefined) {
        const own = existing.settings.has(key) ? await this.ctx.stored(UserSettingsSchema, USER_SETTINGS, user.id) : undefined;
        const userSettings = withLibrary(withDeviceSettings(user.userSettings, own), bundle.library ?? libraryStyle(own));
        save.push({ type: USER_SETTINGS, id: user.id, object: packAny(UserSettingsSchema, USER_SETTINGS, userSettings), ...how });
      }
    }
  }

  // The bundle's widgets the import writes, and skips where their type is another widget's.
  // Answers each widget as the bundle's preview lists it
  private async writeWidgets(run: ImportRun, source: ImportOptions['source']): Promise<BundleWidget[]> {
    const { bundle, existing, conflicts, imported, skipped, write, save } = run;
    const widgets = bundle.widgets.length > 0 ? await this.ctx.bundleWidgets(bundle, existing, conflicts) : [];
    if (widgets.length > 0) {
      imported.widgets = [];
      skipped.widgets = [];
    }
    for (const { name, refused } of widgets) {
      if (refused !== undefined) {
        skipped.widgets!.push(name);
        continue;
      }
      const how = write(name, 'widgets');
      if (how !== undefined) {
        const { pin, size, file, path, ref, own } = bundle.widgets.find((widget) => widget.pin.name === name)!;
        // Where it came from: its folder in the repo, or the file an earlier export kept, or
        // the name of the source it was read from, and its reference at its source, which
        // the lock keeps, without the provenance only a check on this device gives
        const from = source === undefined ? path : typeof source === 'string' ? source : originName(source);
        // The workspace's own widget only from its own backup or a sample: one from a source is
        // someone else's, whatever its scope says
        const record = {
          ...pin, size, source: from, installed: this.ctx.now().toISOString(), ...(ref !== undefined && { ref }), ...(own === true && source === undefined && { own }),
        };
        save.push({ ...widgetKey(name), object: widgetObject({ record, file }), ...how });
      }
    }
    return widgets;
  }

  // The user trusted the commits it carries with it, as a review showed them, or it's the
  // workspace's own: each commit's pin is written trusted now, unless the workspace trusts it already
  private async trustPins({ save }: ImportRun, pins: ReturnType<typeof carried>): Promise<void> {
    const now = this.ctx.now().toISOString();
    for (const { repo, commit, tag, local } of pins) {
      const kept = await readPinOf(this.ctx.store, repo, commit);
      if (kept?.trusted === undefined) {
        const pin = kept ?? { repo, commit, ...(tag !== undefined && { tag }), ...(local === true && { local }), kept: now };
        save.push({ ...pinnedKey(repo, commit), object: pinObject({ ...pin, trusted: now }) });
      }
    }
  }

  // Writes what the import chose, with the dagboards' sources, in one write, and moves the
  // workspace's environment release where the bundle's lock pins a newer one
  private async writeImport({ bundle, imported, save, deletes, data }: ImportRun, source: ImportOptions['source']): Promise<void> {
    const sources = await this.importedSources(bundle, imported, source);
    const written = sources === undefined ? { save: [], delete: [] } : sourcesWrite(sources);
    // The release its lock pins: the workspace's own backup's moves the workspace there, before
    // the write, which would pin the app's in a new workspace, and another's is what its dagboards need
    if (bundle.backup) {
      await this.ctx.environment?.keep(bundle.environment);
    }
    await this.ctx.store.write({ save: [...save, ...written.save], delete: [...deletes, ...written.delete], data });
    if (!bundle.backup) {
      await this.ctx.environment?.brought(bundle.environment, imported.dagboards ?? []);
    }
  }

  /**
   * Keeps the commits of `pins` the workspace doesn't keep yet, as a place the workspace is kept in
   * gives them, with a pin the user trusts, as the import of their own backup writes. A pin with
   * its tree is kept from the pack `read` reads, each object checked against its SHA-1s, as an
   * import checks them. A repo's commit without one is kept by its pin alone: its code is fetched
   * from its repo when a dagboard first opens it, and kept then. Answers why each commit it can't
   * keep is refused, by commit; a place without the pack gives none.
   */
  async keepPinned(pins: readonly PinnedCommit[], read: () => Promise<{ pack: Uint8Array; path: string } | undefined>): Promise<Map<string, string>> {
    const objects = new GitObjects(this.ctx.store, { now: this.ctx.now });
    const missing: (PinnedCommit & { tree: string })[] = [];
    for (const pin of pins) {
      if (pin.tree !== undefined && (await objects.commit(pin.commit)) === undefined) {
        missing.push(pin as PinnedCommit & { tree: string });
      }
    }
    const refused = new Map<string, string>();
    const pack = missing.length === 0 ? undefined : await read();
    if (pack !== undefined) {
      try {
        await objects.unpack(pack.pack, missing, pack.path, { keep: true, refused });
      } catch (err) {
        missing.forEach(({ commit }) => refused.set(commit, messageOf(err)));
      }
    }
    const now = this.ctx.now().toISOString();
    const save: SaveRequest[] = [];
    for (const { repo, commit, tag, tree, local } of pins) {
      const kept = refused.has(commit) ? undefined : await readPinOf(this.ctx.store, repo, commit);
      const fetched = tree === undefined && local !== true;
      if (!refused.has(commit) && kept?.trusted === undefined && (fetched || (await objects.commit(commit)) !== undefined)) {
        save.push({ ...pinnedKey(repo, commit), object: pinObject({ ...(kept ?? { repo, commit, ...(tag !== undefined && { tag }), ...(local === true && { local }), kept: now }), trusted: now }) });
      }
    }
    if (save.length > 0) {
      await this.ctx.store.write({ save });
    }
    return refused;
  }

  // What an untrusted import's preview shows: the dagboards, with their snapshots, the files to
  // review, a repo's own and a format 1 bundle's as the repo layout would write them, the code of
  // the git libraries' commits it carries, `<repo>@<commit>/<path>`, and the library bricks the dagboards use.
  // The dagboards and the library bricks name a default source's library's bricks as the app does,
  // `<library>/<module.path>`, and any other library's by its stored id
  private untrustedBundle(bundle: ReadBundle, pinned: ReadonlyMap<string, { files: Map<string, Uint8Array> }>): UntrustedBundle {
    const library = bundle.library ?? WORKSPACE_LIBRARY;
    const ids = repoBrickIds(library, this.ctx.appLibraries());
    // A repo's bricks at their paths in its package's folder, in either format
    const brickFile = (name: string) => (bundle.folder === undefined ? brickPath(library, name) : `${bundle.folder}${modulePath(name)}.py`);
    const files: UntrustedFile[] = bundle.functions.map(({ id, info }) => ({ path: brickFile(workspaceBrickName(id)), kind: 'brick', id, text: info.code }));
    for (const dagboard of bundle.dagboards) {
      const path = dgbPath(dagboard.id);
      const own = bundle.library === undefined ? undefined : bundle.files.get(path);
      files.push({ path, kind: 'dagboard', id: dagboard.id, text: own === undefined ? dgbText(dagboard, ids) : decode(path, own) });
    }
    for (const { repo, commit } of carried(bundle)) {
      const commitFiles = pinned.get(commit)!.files;
      const { folder } = layoutOf(commitFiles);
      for (const [path, bytes] of commitFiles) {
        if (path.startsWith(folder) && path.endsWith('.py')) {
          files.push({ path: `${repo}@${commit}/${path}`, kind: 'brick', id: `${repo}@${commit}`, text: decode(path, bytes) });
        }
      }
    }
    // Each widget's files, as its folder has them, or as a package holds them
    const shown = new Set<string>();
    for (const { pin, pkg } of bundle.widgets) {
      for (const [path, text] of widgetTexts(pkg)) {
        const own = bundle.files.get(path);
        if (!shown.has(path)) {
          shown.add(path);
          files.push({ path, kind: 'widget', id: pin.name, text: own === undefined ? text : decode(path, own) });
        }
      }
    }
    const forms = libraryBrickForms({ has: (name) => this.ctx.registry.namesShort(name) });
    return {
      dagboards: bundle.dagboards.map(({ id, dagboard, searchMetadata, snapshot }) => ({
        id, dagboard: mapEveryBrick(toGatewayJson(DagboardSchema, dagboard) as JsonObject, (brick) => forms.short(brick)) as unknown as DagboardJson, searchMetadata,
        snapshot: snapshot === undefined ? null : toGatewayJson(DagResultsSchema, snapshot) as DagResultsJson,
      })),
      files: files.sort((a, b) => compare(a.path, b.path)),
      libraryBricks: [...new Set(bundle.dagboards.flatMap(({ dagboard }) => bricksOf(dagboard)))].filter(isStoredLibraryBrick).map((brick) => forms.short(brick)).sort(compare),
    };
  }

  // The sources once the import has written what `imported` lists, or undefined when they don't
  // change: see import()
  private async importedSources(bundle: ReadBundle, imported: BundleIds, source?: string | BundleOrigin): Promise<Sources | undefined> {
    if (imported.dagboards.length === 0) {
      return undefined;
    }
    const sources = await readStoredSources(this.ctx.store);
    let changed = false;
    // The workspace's bricks' code and widgets' files once imported: the bundle's, where it writes them
    const hashes = source === undefined ? undefined : await this.ctx.brickHashes(bundle.functions.filter(({ id }) => imported.functions.includes(id)));
    const types = source === undefined
      ? undefined
      : await this.ctx.widgetHashes(bundle.widgets.filter(({ pin }) => imported.widgets?.includes(pin.name)).map(({ pkg }) => pkg));
    const trusted = this.ctx.now().toISOString();
    const from = typeof source === 'string' ? { file: source } : source && { file: originName(source), origin: source };
    // What a source the user added has, for its updates
    const pinned = typeof source === 'object' ? await sourceHashes(bundle) : undefined;
    for (const id of imported.dagboards) {
      const imported = bundle.dagboards.find((it) => it.id === id)!;
      const dagboard = imported.dagboard;
      const pin = pinned && (await pinOf(imported, pinned));
      const record = from !== undefined
        ? { ...from, trusted, bricks: pick(hashes!, workspaceBricks(dagboard)), ...widgetsOf(types!, dagboard), ...(pin && { pin }) }
        : bundle.backup ? bundle.sources.get(id) : undefined;
      if (record !== undefined) {
        sources.set(id, record);
        changed = true;
      } else {
        changed = sources.delete(id) || changed;
      }
    }
    return changed ? sources : undefined;
  }
}
