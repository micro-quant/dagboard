// The sources the app reads as a bundle of their files (SourceRead) rather than in place: a git
// repo at a commit (git.ts), and a cloud folder someone else made, at the version the user
// reviewed (cloud.ts). Each opens as a workspace's store of its own, in memory, with the
// bundle imported, as a sandbox's is, and a registry and runtime hosts of its own, since
// its code came from outside the app. A newer bundle of it is reviewed file by
// file before the app reads it, with the dagboards it would put out of sync with their
// bricks. The sample dagboards its index lists show in the gallery.

import type { SourceRead } from '@microquant/contracts/bundles';
import type { PackageFile } from '@microquant/contracts/runtime-worker';
import { DAGSchema, type DAGJson } from '@microquant/contracts/shared/dag';
import { FunctionMetadataSchema, type FunctionMetadata, type FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type { OutOfSyncDagboard, SourceFileChange, SourceSample } from '@microquant/contracts/sources';
import { dagFunctionNodes, outOfSyncNodes } from '@microquant/model/dashboards/utils/brick-api';
import { unifiedDiff } from '../bundles/diff.ts';
import { compare } from '../bundles/files.ts';
import { readBundleFiles, type BundleDagboard } from '../bundles/format.ts';
import { isRepo, layoutOf, readRepo } from '../bundles/repo.ts';
import { WorkspaceBundles } from '../bundles/workspace.ts';
import { sameBytes } from '../bytes.ts';
import { BrickExecutor } from '../hosts/executor.ts';
import type { RuntimeHosts } from '../hosts/host.ts';
import { FunctionRegistry, libraryBricksOf, type LibraryBricks } from '../registry/registry.ts';
import { toGatewayJson } from '../protojson.ts';
import { RuntimeCatalogue } from '../runtimes.ts';
import { ObjectStore } from '../store/object-store.ts';
import { EmptyDriver, OverlayDriver } from '../store/overlay.ts';
import { pythonDeclarations } from './declarations.ts';
import type { SourceConnection } from './driver.ts';
import { bundleSamples } from './samples.ts';

export interface BundledSourceOptions {
  /**
   * The runtime hosts of each source, as it opens, and how to close them, as it closes: the worker
   * entry gives each a pool of Pyodide hosts of its own, as each sandbox has, which put `packages`,
   * a git library's files, on their import path.
   */
  hosts: (packages?: readonly PackageFile[]) => { hosts: RuntimeHosts; close(): void };
  /** The app's libraries' bricks, which a source's dagboards may use. Default: none. */
  library?: LibraryBricks;
  /** The runtime catalogue. Default: Pyodide's Python. */
  runtimes?: RuntimeCatalogue;
}

/** A source's bundle, opened: its store, its hosts, its samples, and how to close both. */
interface OpenedBundle {
  store: ObjectStore;
  hosts: RuntimeHosts;
  samples: SourceSample[];
  /** The store's files as `library`'s repo has them, by path, which a git source's saves commit. */
  repoFiles(library: string): Promise<Map<string, Uint8Array>>;
  close(): void;
}

/**
 * Opens `bundle` into a store of its own, with hosts of its own, which also read the metadata of
 * the bricks whose metadata the bundle doesn't keep, and put `packages` on their import path. No
 * bundle opens an empty store. Rejects as Import does.
 */
export async function openBundle(
  bundle: Uint8Array | undefined, { hosts: hostsOf, library = [], runtimes = new RuntimeCatalogue() }: BundledSourceOptions, packages?: readonly PackageFile[],
): Promise<OpenedBundle> {
  const { hosts, close } = hostsOf(packages);
  const store = new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });
  const closeAll = () => {
    store.close();
    close();
  };
  const registry: FunctionRegistry = new FunctionRegistry({
    store, library, extractor: { extractMetadata: (runtime, request) => bricks.extractMetadata(runtime, request) },
  });
  const bricks = new BrickExecutor({ hosts, registry });
  const bundles = new WorkspaceBundles({ store, registry, runtimes });
  try {
    if (bundle !== undefined) {
      await bundles.import(bundle, 'replace');
    }
  } catch (err) {
    closeAll();
    throw err;
  }
  return {
    store, hosts, samples: bundle === undefined ? [] : bundleSamples(bundle), repoFiles: (named) => bundles.repoFiles(named), close: closeAll,
  };
}

/**
 * The reads that adds and reviews made, the newest few, by a key of the source and the version
 * read, which the next open of that version takes rather than reading the source again.
 */
export class KeptReads {
  private readonly limit: number;
  // Oldest first
  private readonly reads = new Map<string, SourceRead>();

  constructor(limit = 4) {
    this.limit = limit;
  }

  keep(key: string, read: SourceRead): void {
    this.reads.delete(key);
    this.reads.set(key, read);
    for (const oldest of this.reads.keys()) {
      if (this.reads.size <= this.limit) {
        break;
      }
      this.reads.delete(oldest);
    }
  }

  take(key: string): SourceRead | undefined {
    const read = this.reads.get(key);
    this.reads.delete(key);
    return read;
  }
}

/** The files that differ from `before` to `after`, in path order, with a text file's diff and its text now. */
export function changes(before: Map<string, Uint8Array>, after: Map<string, Uint8Array>): SourceFileChange[] {
  const files: SourceFileChange[] = [];
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort(compare)) {
    const was = before.get(path);
    const now = after.get(path);
    if (was !== undefined && now !== undefined && sameBytes(was, now)) {
      continue;
    }
    const change = was === undefined ? 'added' : now === undefined ? 'removed' : 'changed';
    if (path.startsWith('data/')) {
      files.push({ path, change });
      continue;
    }
    files.push({ path, change, diff: unifiedDiff(path, text(was), text(now)), ...(now !== undefined && { text: text(now) }) });
  }
  return files;
}

/**
 * What a source's library requires at the version its files are, as its pyproject.toml says, or
 * its pyenv.json and renv.json in workspace format 4: the environment release in `[tool.bricks]`
 * requires-environment, or the newer of pyenv.json's and renv.json's `release`, if any. Undefined for files with neither a
 * pyproject.toml nor format 4's files the app can read, which say nothing of it.
 */
export function requiresOf(files: Map<string, Uint8Array>): SourceConnection['requires'] {
  try {
    const layout = layoutOf(files);
    const release = pythonDeclarations(layout).release?.release;
    return release === undefined ? {} : { environment: release };
  } catch {
    return undefined;
  }
}

const text = (bytes: Uint8Array | undefined): string | undefined => (bytes === undefined ? undefined : new TextDecoder().decode(bytes));

/** The names of the app's libraries, whose bricks a source's dagboards name `<library>/<module.path>` in its files. */
export const appLibraries = ({ library }: BundledSourceOptions): string[] => [...new Set(libraryBricksOf(library).map(({ library: name }) => name))];

/**
 * The dagboards of `after` whose function nodes it puts out of sync with the bundle's own bricks
 * and `before` didn't, in id order, by @microquant/model's brick API check: a brick it
 * removes, or whose inputs or outputs it makes differ from the nodes'. A brick whose metadata
 * `after` doesn't keep isn't checked, since the app runs none of its code before the user applies
 * it, and the app's libraries' bricks don't change with a source. A bundle the app can't
 * read lists none: opening it says why.
 */
export async function outOfSync(before: Map<string, Uint8Array>, after: Map<string, Uint8Array>, appLibraries: readonly string[]): Promise<OutOfSyncDagboard[]> {
  const [was, now] = await Promise.all([outOfSyncBricks(before, appLibraries), outOfSyncBricks(after, appLibraries)]);
  return [...now]
    .map(([id, bricks]) => ({ id, bricks: bricks.filter((brick) => !was.get(id)?.includes(brick)) }))
    .filter(({ bricks }) => bricks.length > 0)
    .sort((a, b) => compare(a.id, b.id));
}

// The own bricks, in id order, that each dagboard of a bundle has nodes out of sync with
async function outOfSyncBricks(files: Map<string, Uint8Array>, appLibraries: readonly string[]): Promise<Map<string, string[]>> {
  const read = await readOwn(files, appLibraries).catch(() => undefined);
  const outOfSync = new Map<string, string[]>();
  if (read === undefined) {
    return outOfSync;
  }
  // A brick the bundle has with no metadata isn't checked; one it lacks is missing
  const checked = ({ functionId }: { functionId: string }) => functionId.startsWith(OWN) && (!read.bricks.has(functionId) || read.bricks.get(functionId) !== undefined);
  const metadata = Object.fromEntries(read.bricks);
  for (const { id, dagboard } of read.dagboards) {
    const dag = dagboard.dag === undefined ? undefined : (toGatewayJson(DAGSchema, dagboard.dag) as DAGJson);
    const nodes = Object.fromEntries(Object.entries(dagFunctionNodes(dag)).filter(([, node]) => checked(node)));
    const bricks = [...new Set(Object.values(outOfSyncNodes(nodes, metadata)).map(({ functionId }) => functionId))].sort(compare);
    if (bricks.length > 0) {
      outOfSync.set(id, bricks);
    }
  }
  return outOfSync;
}

const OWN = '_private/';

// A bundle's dagboards, and its own bricks with the metadata it keeps, if it does, in either format
async function readOwn(files: Map<string, Uint8Array>, appLibraries: readonly string[]): Promise<{
  dagboards: BundleDagboard[];
  bricks: Map<string, FunctionMetadataJson | undefined>;
}> {
  const json = (metadata: FunctionMetadata | undefined) => (metadata === undefined ? undefined : toGatewayJson(FunctionMetadataSchema, metadata) as FunctionMetadataJson);
  if (isRepo(files)) {
    const { dagboards, bricks } = await readRepo(files, appLibraries);
    return { dagboards, bricks: new Map(bricks.map(({ id, metadata }) => [id, json(metadata)])) };
  }
  const { dagboards, functions } = readBundleFiles(files);
  return { dagboards, bricks: new Map(functions.map(({ id, info }) => [id, json(info.metadata)])) };
}
