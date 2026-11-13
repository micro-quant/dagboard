// What the parts of the workspace's bundles (workspace.ts) share: the options, and the BundlesContext
// that reads and checks a bundle for export, import and updates. The helpers each part uses are in
// context/, and this module re-exports them:
//   bundle.ts, the bundle as read and what the workspace has before an import;
//   hashes.ts, the hashes and pins of a source's dagboards, bricks and widgets;
//   changes.ts, the files an update changes, and a widget's changed files;
//   settings.ts, the user settings' workspace and device parts, and the workspace's library they name;
//   stored.ts, the store's objects as their messages;
//   files.ts, the dagboard and brick files an import or update writes, and a dagboard's write.

import { clone, create, toJson, type DescMessage, type MessageShape } from '@bufbuild/protobuf';
import { widgetCatalog } from '@microquant/contracts/ai';
import type { BundleConflicts, BundleImport, BundleOrigin, BundleWidget } from '@microquant/contracts/bundles';
import { gitReference } from '@microquant/contracts/dgb';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { widgetFileSha256s, widgetFilesSha256 } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { FunctionInfoSchema, type FunctionInfo, type FunctionMetadata } from '@microquant/contracts/shared/faasd';
import {
  RuntimeEnvironmentIdSchema, type RuntimeDescriptor, type RuntimeEnvironmentId, type RuntimeEnvironmentIdJson,
} from '@microquant/contracts/shared/runtime';
import { messageOf } from '../../errors.ts';
import type { FunctionRegistry } from '../../registry/registry.ts';
import { PYODIDE_PYTHON, type RuntimeCatalogue } from '../../runtimes.ts';
import type { ObjectStore } from '../../store/object-store.ts';
import { DAGBOARD } from '../../store/service.ts';
import { InstalledWidgets, listed } from '../../widgets/installed.ts';
import { compare, invalid } from '../files.ts';
import type { GitHostsOptions } from '../git-hosts.ts';
import { APPEARANCE, bricksOf, EDITION, readBundleFiles, runtimeKey, USER_SETTINGS, type BundleFunction } from '../format.ts';
import { brickPath, isRepo, readRepo, WORKSPACE_LIBRARY, workspaceBrickName } from '../repo.ts';
import { codeHash, type WidgetHashes } from '../sources.ts';
import { carried, type Existing, type ReadBundle } from './context/bundle.ts';
import { PRIVATE } from './context/hashes.ts';
import { settingKey } from './context/settings.ts';
import { stored } from './context/stored.ts';

export { carried, type Existing, ids, type ReadBundle } from './context/bundle.ts';
export { type Change, widgetChanges, widgetTexts } from './context/changes.ts';
export { dagboardWrite, dgbText, topModules, withRuntime } from './context/files.ts';
export { type BundleHashes, dagboardHash, pick, pinOf, sourceHashes, sourceOf, widgetsOf, workspaceBricks } from './context/hashes.ts';
export { libraryStyle, SETTINGS_ID, settingKey, sharedSettings, withDeviceSettings, withLibrary } from './context/settings.ts';
export { any, packAny, PUSHES, stored } from './context/stored.ts';

export interface WorkspaceBundlesOptions {
  store: ObjectStore;
  registry: FunctionRegistry;
  runtimes: RuntimeCatalogue;
  /** The clock for when the user trusted a dagboard from outside. */
  now?: () => Date;
  /** How a push reaches the git hosts. Default: the global fetch, to the hosts' own APIs. */
  git?: GitHostsOptions;
  /**
   * The library a git library's commit the workspace keeps is, as its `pyproject.toml` names it, or
   * undefined when the workspace can't open it. Default: none known, so the dagboards' files name
   * its bricks `<repo>@<commit>/<module.path>`.
   */
  pinnedLibrary?: (repo: string, commit: string) => Promise<string | undefined>;
  /**
   * The workspace's release of the managed Python environment: what its lock pins, and what
   * the lock of a bundle it imports pins, which it takes from its own backup, and otherwise records
   * as what the dagboards brought in need. Default: none, so its locks pin no release.
   */
  environment?: BundleEnvironment;
}

/** What WorkspaceBundles reads and tells of the workspace's environment release (environments/workspace.ts). */
interface BundleEnvironment {
  /** The release the workspace's lock pins. */
  locked(): Promise<string | undefined>;
  /** Takes a release from the workspace's own lock, where it's newer. */
  keep(release: string | undefined): Promise<void>;
  /** Records the release the lock of dagboards brought in pins, by id, where it's newer. */
  brought(release: string | undefined, dagboards: readonly string[]): Promise<void>;
}

/** How an import goes: the default writes, as a backup's or a sample's does. */
export interface ImportOptions {
  /** Reads the bundle for its untrusted preview: nothing is written, and none of its code runs. */
  untrusted?: boolean;
  /**
   * Where a bundle from outside came from, which the user trusted: the name of its file, or the
   * origin of a source the user added. The import records it as the source of each dagboard it writes.
   */
  source?: string | BundleOrigin;
}

/** What the parts of WorkspaceBundles share: the stores they work on, and the reading and checking that export, import and updates all do. */
export class BundlesContext {
  readonly store: ObjectStore;
  readonly registry: FunctionRegistry;
  readonly runtimes: RuntimeCatalogue;
  readonly now: () => Date;
  readonly git: GitHostsOptions;
  readonly widgets: InstalledWidgets;
  readonly pinnedLibrary: (repo: string, commit: string) => Promise<string | undefined>;
  readonly environment?: BundleEnvironment;

  constructor({ store, registry, runtimes, now = () => new Date(), git = {}, pinnedLibrary = async () => undefined, environment }: WorkspaceBundlesOptions) {
    this.store = store;
    this.environment = environment;
    this.registry = registry;
    this.runtimes = runtimes;
    this.now = now;
    this.git = git;
    this.pinnedLibrary = pinnedLibrary;
    this.widgets = new InstalledWidgets({ store, now });
  }

  /** The names of the app's libraries, whose bricks a repo's dagboards name `<library>/<module.path>`. */
  appLibraries(): string[] {
    return this.registry.libraries().map(({ name }) => name);
  }

  /**
   * A brick's metadata, as the runtime of the workspace's `.py` bricks reads it from its code: the
   * catalogue's Python. Rejects as the runtime does.
   */
  readMetadata(code: string): Promise<FunctionMetadata> {
    return this.registry.readMetadata(this.pythonRuntime(), code);
  }

  // A bundle's files, in either format, as format 1's reader gives them, with a repo's library and
  // whether it's a backup, with its sources then. A repo's brick whose metadata its files don't have has none.
  async read(files: Map<string, Uint8Array>): Promise<ReadBundle> {
    if (!isRepo(files)) {
      return { ...readBundleFiles(files), files, backup: false, sources: new Map(), widgets: [], commits: [] };
    }
    const repo = await readRepo(files, this.appLibraries());
    return {
      formatVersion: repo.formatVersion, edition: repo.edition, build: repo.build, runtimes: repo.lock.runtimes, library: repo.library, folder: repo.folder,
      dagboards: repo.dagboards.map(({ id, dagboard, searchMetadata, snapshot }) => ({ id, dagboard, searchMetadata, ...(snapshot !== undefined && { snapshot }) })),
      functions: repo.bricks.map(({ id, code, metadata }) => ({ id, info: create(FunctionInfoSchema, { code, metadata }) })),
      data: repo.data,
      settings: repo.settings,
      files,
      backup: repo.backup && repo.edition === EDITION,
      sources: repo.sources,
      widgets: repo.widgets,
      commits: repo.lock.commits ?? [],
      ...(repo.pack !== undefined && { pack: repo.pack }),
      ...(repo.lock.environment !== undefined && { environment: repo.lock.environment }),
    };
  }

  // The bundle's widget packages, by name, as its preview shows them: whether one of each name is
  // installed, and why it can't be, when its widget's type is a built-in widget's, another package's
  // that stays installed, or an earlier one of the bundle's. Replacing, as the preview has it, a
  // package of a name the bundle has goes; skipping, it stays, and the bundle's isn't installed.
  async bundleWidgets(bundle: ReadBundle, existing: Existing, conflicts: BundleConflicts = 'replace'): Promise<BundleWidget[]> {
    const builtIn = new Set(widgetCatalog.map(({ subType }) => subType));
    const installed = new Map<string, string>();
    for (const stored of await this.widgets.stored()) {
      const { pkg } = await listed(stored);
      if (pkg !== undefined && (conflicts === 'skip' || !bundle.widgets.some(({ pin }) => pin.name === stored.record.name))) {
        installed.set(pkg.manifest.widget.subType, stored.record.name);
      }
    }
    const taken = new Map<string, string>();
    return [...bundle.widgets].sort((a, b) => compare(a.pin.name, b.pin.name)).map(({ pin, pkg }) => {
      const { license, repository, widget: { kind, subType } } = pkg.manifest;
      const exists = existing.widgets.has(pin.name);
      if (conflicts === 'skip' && exists) {
        return { ...pin, license, repository, kind, subType, exists };
      }
      const refused = builtIn.has(subType)
        ? `its widget's type, ${subType}, is a built-in widget's`
        : installed.has(subType)
          ? `its widget's type, ${subType}, is ${installed.get(subType)}'s, which is installed`
          : taken.has(subType)
            ? `its widget's type, ${subType}, is ${taken.get(subType)}'s, which the bundle has too`
            : undefined;
      if (refused === undefined) {
        taken.set(subType, pin.name);
      }
      return { ...pin, license, repository, kind, subType, exists, ...(refused !== undefined && { refused }) };
    });
  }

  // The SHA-256 of each of the workspace's bricks' code, by name, with `written`'s code in place of theirs
  async brickHashes(written: BundleFunction[] = []): Promise<Map<string, string>> {
    const code = new Map((await this.registry.temporaryBricks()).map(({ functionId, info }) => [functionId, info.code]));
    written.forEach(({ id, info }) => code.set(id, info.code));
    const hashes = new Map<string, string>();
    for (const [id, text] of code) {
      if (PRIVATE.test(id)) {
        hashes.set(id.slice('_private/'.length), await codeHash(text));
      }
    }
    return hashes;
  }

  // The SHA-256 of each installed widget's files, and of each of them, by its type, with `written`'s packages in place of those of their types
  async widgetHashes(written: WidgetPackage[] = []): Promise<Map<string, WidgetHashes>> {
    const packages = new Map<string, WidgetPackage>();
    for (const stored of await this.widgets.stored()) {
      const { pkg } = await listed(stored);
      if (pkg !== undefined) {
        packages.set(pkg.manifest.widget.subType, pkg);
      }
    }
    written.forEach((pkg) => packages.set(pkg.manifest.widget.subType, pkg));
    return new Map(await Promise.all([...packages].map(async ([type, pkg]) => [type, { sha256: await widgetFilesSha256(pkg), files: await widgetFileSha256s(pkg) }] as const)));
  }

  // A repo's brick with the metadata its runtime reads from its code
  async withMetadata(id: string, info: FunctionInfo, library = WORKSPACE_LIBRARY): Promise<FunctionInfo> {
    try {
      return create(FunctionInfoSchema, { code: info.code, metadata: await this.readMetadata(info.code) });
    } catch (err) {
      throw invalid(`${brickPath(library, workspaceBrickName(id))} can't be read as a brick: ${messageOf(err)}`);
    }
  }

  // The runtime that runs the workspace's .py bricks: the catalogue's Python
  pythonRuntime(): RuntimeEnvironmentId {
    const python = this.runtimes.list(create(RuntimeEnvironmentIdSchema, { org: '*', bucket: '*', name: '*' })).find(({ language }) => language === 'python');
    return clone(RuntimeEnvironmentIdSchema, python?.id ?? PYODIDE_PYTHON.id!);
  }

  // A stored object as its message, or undefined when it isn't there or is another type
  async stored<Desc extends DescMessage>(schema: Desc, type: string, id: string): Promise<MessageShape<Desc> | undefined> {
    try {
      return stored(schema, type, (await this.store.get(type, id)).object);
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        return undefined;
      }
      throw err;
    }
  }

  catalogue(): Map<string, RuntimeDescriptor> {
    const all = this.runtimes.list(create(RuntimeEnvironmentIdSchema, { org: '*', bucket: '*', name: '*' }));
    return new Map(all.map((runtime) => [runtimeKey(runtime.id), runtime]));
  }

  async existing(): Promise<Existing> {
    const [dagboards, functions, data, userSettings, appearances, widgets] = await Promise.all([
      this.store.list(DAGBOARD), this.registry.temporaryBricks(), this.store.dataPaths(), this.store.list(USER_SETTINGS), this.store.list(APPEARANCE),
      this.widgets.stored(),
    ]);
    return {
      dagboards: new Set(dagboards.map(({ id }) => id)),
      functions: new Set(functions.map(({ functionId }) => functionId)),
      data: new Set(data),
      settings: new Set([...userSettings, ...appearances].map(({ type, id }) => settingKey(type, id))),
      widgets: new Set(widgets.map(({ record }) => record.name)),
    };
  }

  // The runtimes the bundle uses that the catalogue doesn't have, and the bricks its dagboards
  // use that neither the bundle, with the git libraries' commits it carries, the workspace nor the library has
  async missing(bundle: ReadBundle, existing: Existing): Promise<Pick<BundleImport, 'missingRuntimes' | 'missingBricks'>> {
    const catalogue = this.catalogue();
    const runtimes = new Map<string, RuntimeEnvironmentIdJson>();
    for (const id of [...bundle.runtimes.map((runtime) => runtime.id), ...bundle.functions.map(({ info }) => info.metadata?.runtimeEnvId)]) {
      if (id !== undefined && !catalogue.has(runtimeKey(id))) {
        runtimes.set(runtimeKey(id), toJson(RuntimeEnvironmentIdSchema, id));
      }
    }
    const bundled = new Set(bundle.functions.map(({ id }) => id));
    const commits = new Set(carried(bundle).map(({ repo, commit }) => `${repo}@${commit}`));
    // A repo's bricks without metadata run in the catalogue's Python, which it has
    const bricks = new Set<string>();
    for (const id of new Set(bundle.dagboards.flatMap(({ dagboard }) => bricksOf(dagboard)))) {
      const git = gitReference(id);
      if (git !== undefined && commits.has(`${git.repo.toLowerCase()}@${git.commit}`)) {
        continue;
      }
      if (!bundled.has(id) && !existing.functions.has(id) && !(await this.registry.get(id).then(() => true, () => false))) {
        bricks.add(id);
      }
    }
    return {
      missingRuntimes: [...runtimes.keys()].sort(compare).map((key) => runtimes.get(key)!),
      missingBricks: [...bricks].sort(compare),
    };
  }
}
