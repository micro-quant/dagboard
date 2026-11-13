// The state a folder's sync shares between its steps (sync.ts), and the helpers they all use.
//
// Its parts are in state/: options.ts, what the sync is given and what it reports; parts.ts, what a
// file holds, each side's view of a path and the working copy's keys; paths.ts, where the folder
// keeps things and the path helpers; errors.ts, the failures that stop the sync; and libraries.ts,
// the libraries the dagboards' files name bricks by. SyncState, here, holds what each step shares.

import type { HostedRepo } from '@microquant/contracts/bundles';
import type { BrickIds } from '@microquant/contracts/dgb';
import { PYTHON_BRICKS_FOLDER, type PinnedCommit } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { FunctionMetadata } from '@microquant/contracts/shared/faasd';
import { widgetFilesSha256, widgetFolderFiles } from '@microquant/contracts/widget-packages';
import { sha256 } from '../../../bundles/files.ts';
import { decode, dgbFile, resultsPath, settingFile, snapshotFile, titleOf, type LockedWidget } from '../../../bundles/repo.ts';
import { sourcesFile } from '../../../bundles/sources.ts';
import type { SyncedFile } from '../device.ts';
import { findFile, listFiles, type FileState, type FolderFile } from '../handles.ts';
import { fatal } from './state/errors.ts';
import type { SyncOptions, SyncReport } from './state/options.ts';
import type { Local, Outcome, Part, Remote } from './state/parts.ts';
import { SNAPSHOTS } from './state/paths.ts';

export { fatal, newer } from './state/errors.ts';
export { alsoNaming, librariesText } from './state/libraries.ts';
export type { ForkRefs, ForkRefUpdate, RepoServices, SyncOptions, SyncReport } from './state/options.ts';
export { format1Key, keyOfPart, type Local, type Outcome, type Part, type Remote } from './state/parts.ts';
export { DAGBOARDS, DATA, fold, foldersOf, FORMAT_1, keptByFormat1, keptPlace, METADATA, PACKAGES, snapshotOf, SNAPSHOTS } from './state/paths.ts';

/** What each step of a sync shares: its options, what it found on both sides, what it decided, and what it did. */
export abstract class SyncState {
  protected readonly o: SyncOptions;
  protected readonly report: SyncReport = { written: [], removed: [], imported: [], deleted: [], conflicts: [], skipped: [], deferred: false };
  // conflicts/ folders are named by the time the sync started, with no colons for Windows
  protected readonly stamp: string;
  protected readonly appLibraries: string[];
  protected base = new Map<string, SyncedFile>();
  // Each path's state as recorded so far
  protected readonly recorded = new Map<string, SyncedFile>();
  protected readonly locals = new Map<string, Local>();
  protected readonly remotes = new Map<string, Remote>();
  // The folders the folder's listed files are in, by their paths as fold gives them, with each
  // spelling there: a disk that tells case apart can have two
  protected readonly folders = new Map<string, Set<string>>();
  protected readonly plan = new Map<string, Outcome>();
  protected conflictCopies = 0;
  // The workspace's library: the name the sync keeps, the one the user's settings had, and the one
  // pyproject.toml had, with its text, when it names one
  protected library = '';
  protected localLibrary = '';
  protected pyproject?: { file: FolderFile; blob: FileState; text?: string; library?: string };
  // Whether the folder is in workspace format 4, which a read-only sync reads: its settings.json
  // names the library, whose package's files are in `logicbricks/python/<library>/`, synced by
  // their paths in format 3's `<library>/`, and the sync writes nothing derived
  protected format4 = false;
  // How the dagboards' files name the bricks, and how they're read: by the old names too, and by
  // the libraries of the folder's lock. The sync compares a dagboard by what its bricks are, so
  // `ids` names each git library's brick by its commit, and `writeIds` writes it by its library
  // where the lock the sync writes gives that library this commit.
  protected ids!: BrickIds;
  protected readIds!: BrickIds;
  protected writeIds?: BrickIds;
  // The folder's lock's commits, those the sync's lock gives libraries, and whether the folder's
  // lock gives them other commits than the last sync's did, so a dagboard's file whose bytes are
  // the same may name other commits
  protected folderPins: PinnedCommit[] = [];
  protected libraries: PinnedCommit[] = [];
  protected lockMoved = false;
  // Whether the library has a new name, so the dagboards' files that name the old one are rewritten
  protected relabel = false;
  // The lock as the sync found it, and the widget packages it pins, by name
  protected lock?: Uint8Array;
  protected locked = new Map<string, LockedWidget>();
  // The environment release the folder's lock pins
  protected folderEnvironment?: string;
  // The package files an earlier release kept that the folder still has
  protected readonly packages = new Set<string>();
  // The dagboards whose results are kept with them, and the repo the folder is pushed to, as the
  // user's settings say after the sync
  protected committed = new Set<string>();
  protected repo?: HostedRepo;
  // What the folder holds in step with the working copy after the sync, by path, and the metadata of its bricks
  protected readonly synced = new Map<string, Part>();
  protected readonly metadata = new Map<string, FunctionMetadata>();

  constructor(options: SyncOptions) {
    this.o = options;
    this.stamp = options.now().toISOString().replace(/:/g, '-');
    this.appLibraries = options.repo.appLibraries();
  }

  // A file as it is now, or undefined when it can't be read: then the sync leaves it alone, rather
  // than take it for deleted
  protected async stat(file: FolderFile): Promise<FileState | undefined> {
    try {
      return await file.handle.getFile();
    } catch (err) {
      fatal(err);
      this.leave(file.path);
      return undefined;
    }
  }

  // A part's SHA-256, which the sync compares: its file's, or a widget's files' (widgetFilesSha256)
  protected hashOf(part: Part): Promise<string> {
    return part.kind === 'widget' ? widgetFilesSha256(part.pkg) : sha256(this.partBytes(part));
  }

  // A path's files as the repo keeps them, by path: its own, or a widget's in its folder
  protected filesOf(path: string, part: Part): Map<string, Uint8Array> {
    return part.kind === 'widget' ? widgetFolderFiles(part.pkg) : new Map([[path, this.partBytes(part)]]);
  }

  // A file's bytes as the repo keeps them, a dagboard's naming its bricks as `ids` does
  protected partBytes(part: Exclude<Part, { kind: 'widget' }>, ids = this.ids): Uint8Array {
    switch (part.kind) {
      case 'dagboard':
        return dgbFile(part, ids);
      case 'snapshot':
        return snapshotFile(part.id, part.snapshot, false).bytes;
      case 'brick':
        return new TextEncoder().encode(part.code);
      case 'user':
      case 'appearance':
        return settingFile(part).bytes;
      case 'sources':
        return sourcesFile(part.sources);
      case 'data':
        return part.bytes;
    }
  }

  // The folder of the library's package in the folder: `<library>`, or format 4's
  protected get packageFolder(): string {
    return this.format4 ? `${PYTHON_BRICKS_FOLDER}/${this.library}` : this.library;
  }

  // Where the folder keeps a path's file: a snapshot in `dagboards/` when its dagboard's results
  // are kept with it, and a brick in format 4's package folder in a folder of that format
  protected placeOf(path: string): string {
    if (this.format4 && path.startsWith(`${this.library}/`)) {
      return `${PYTHON_BRICKS_FOLDER}/${path}`;
    }
    const title = path.startsWith(SNAPSHOTS) ? titleOf(path) : undefined;
    return title !== undefined && this.committed.has(title) ? resultsPath(title) : path;
  }

  // A file's bytes, or undefined when it can't be read, which skips it
  protected async bytes(file: FolderFile): Promise<Uint8Array | undefined> {
    const blob = await this.stat(file);
    return blob && new Uint8Array(await blob.arrayBuffer());
  }

  // A file's text, or undefined when it isn't UTF-8 text, which skips it
  protected async text(file: FolderFile): Promise<string | undefined> {
    const bytes = await this.bytes(file);
    try {
      return bytes && decode(file.path, bytes);
    } catch {
      this.skip(file.path);
      return undefined;
    }
  }

  // Removes a folder that has no files left the sync sees, from the folder it's in, since a
  // handle's removeEntry takes a name, not a path
  protected async removeEmpty(path: string): Promise<void> {
    try {
      if ((await listFiles(this.o.folder, path, true)).length === 0 && (await findFile(this.o.folder, path)) === undefined) {
        const names = path.split('/');
        const name = names.pop()!;
        let parent = this.o.folder;
        for (const part of names) {
          parent = await parent.getDirectoryHandle(part);
        }
        await parent.removeEntry(name, { recursive: true });
      }
    } catch (err) {
      fatal(err);
    }
  }

  // Keeps these files' states, and forgets those at `forget`, on the device
  protected async record(files: SyncedFile[], forget: string[] = []): Promise<void> {
    await this.o.device.record(files, forget);
    files.forEach((file) => this.recorded.set(file.path, file));
    forget.forEach((path) => this.recorded.delete(path));
  }

  protected state(path: string, hash: string, blob: FileState, object?: string): SyncedFile {
    return { path, hash, lastModified: blob.lastModified, size: blob.size, ...(object !== undefined && { object }), ...(blob.blob !== undefined && { blob: blob.blob }) };
  }

  // A path the sync can't take: left alone on both sides
  protected leave(path: string): void {
    this.plan.set(path, 'leave');
    this.skip(path);
  }

  protected skip(path: string): void {
    if (!this.report.skipped.includes(path)) {
      this.report.skipped.push(path);
    }
  }

  // Stops before the next write once the driver has closed
  protected check(): void {
    if (this.o.closed()) {
      throw new RpcError(Code.CANCELLED, 'The folder stopped syncing: its driver closed');
    }
  }
}
