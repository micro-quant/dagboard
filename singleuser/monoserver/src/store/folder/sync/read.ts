// A folder's sync, its first steps (sync.ts): the library's name, and what the folder and the working copy hold.
//
// Each step is on a class of its own in read/, one built on another, since each uses the sync's
// state and helpers (state.ts) and the steps before it: library.ts, SyncLibrary, the library's
// name and the package's files moved when it's renamed; files.ts, SyncFileReader, the path each
// of the folder's files is synced by and what it holds; folder.ts, SyncFolderReader, what the
// folder holds, with its lock, its widgets' folders and the package files an earlier release kept;
// and working-copy.ts, SyncCopyReader, what the working copy holds. SyncReader, here, builds on
// them all, with the steps that need both sides read: the package files moved to their widgets'
// folders, and forgotten once gone, and the package's modules that aren't bricks, left to the folder.

import { REPO_WIDGETS, type WidgetPin } from '@microquant/contracts/widget-packages';
import { sha256 } from '../../../bundles/files.ts';
import { isBrickFile, metadataPath, repoWidgetName } from '../../../bundles/repo.ts';
import { findFile } from '../handles.ts';
import { PACKAGES } from './state.ts';
import { SyncCopyReader } from './read/working-copy.ts';

export abstract class SyncReader extends SyncCopyReader {
  // ** Both sides read ** //

  // The widgets an earlier release kept as package files, `.dagboard/widgets/<name>.tgz`, by their
  // folders: the last sync's state of a package's file is its folder's, where a side didn't change
  // it since, so the folder's file comes in, or the working copy's widget goes, as a change does,
  // and the widget's folder replaces the file. A file that can't be read leaves its widget alone.
  protected async movePackages(): Promise<void> {
    const widgets = new Map<string, string>();
    for (const [path, local] of this.locals) {
      if (path.startsWith(REPO_WIDGETS)) {
        widgets.set((local.part() as { pin: WidgetPin }).pin.name, path);
      }
    }
    this.remotes.forEach((remote, path) => {
      if (remote.files === undefined && remote.part?.kind === 'widget') {
        widgets.set(remote.part.pin.name, path);
      }
    });
    for (const [file, last] of this.base) {
      const path = file.startsWith(PACKAGES) ? widgets.get(repoWidgetName(file) ?? '') : undefined;
      if (path === undefined || this.base.has(path)) {
        continue;
      }
      const local = this.locals.get(path);
      const remote = this.remotes.get(path);
      if (this.packages.has(file) && remote?.file.path !== file && remote?.other?.path !== file) {
        this.leave(path);
        continue;
      }
      // The folder's file is unchanged when its size and time are, or else its contents: the
      // earlier release recorded their SHA-256, so a copy that only gave it a new time is too
      const unchanged = remote !== undefined && ((remote.blob.lastModified === last.lastModified && remote.blob.size === last.size)
        || (remote.file.path === file && remote.bytes !== undefined && (await sha256(remote.bytes)) === last.hash));
      const hash = local !== undefined && local.record?.metadata.hash === last.object ? local.hash : unchanged ? remote.hash : undefined;
      if (hash !== undefined) {
        this.base.set(path, { ...last, path, hash });
      }
    }
  }

  // The package's files moved to the folder of the library's new name, once the sync goes on, as
  // a sync that may stop for the user's word waits to (SyncLibrary.moving), and the folder's files
  // read there before found where they are now: one that didn't move is left alone
  protected async moveDeferred(): Promise<void> {
    if (this.moving === undefined) {
      return;
    }
    await this.moveLibrary(this.moving, this.library);
    this.moving = undefined;
    for (const [path, remote] of this.remotes) {
      if (!path.startsWith(`${this.library}/`)) {
        continue;
      }
      const file = await findFile(this.o.folder, path);
      const blob = file && (await this.stat(file));
      if (file === undefined || blob === undefined) {
        this.leave(path);
        continue;
      }
      remote.file = file;
      remote.blob = blob;
    }
  }

  // The last syncs' states of the package files an earlier release kept that are gone now
  protected async forgetPackages(): Promise<void> {
    const gone = [...this.recorded.keys()].filter((path) => path.startsWith(PACKAGES) && (!this.packages.has(path) || this.report.removed.includes(path)));
    if (gone.length > 0) {
      await this.record([], gone);
    }
  }

  // The package's modules that aren't bricks, which the working copy never had: the folder's own.
  // One that `.dagboard/bricks/` describes is a brick another device synced, such as `_helper`,
  // which the app saves under a name bridge-core doesn't find as a brick.
  protected async leaveHelpers(): Promise<void> {
    for (const [path, remote] of this.remotes) {
      if (path.startsWith(`${this.library}/`) && !this.locals.has(path) && !this.base.has(path) && (await this.read(path, remote))) {
        const { name, code } = remote.part as { name: string; code: string };
        if (!isBrickFile(path.slice(this.library.length + 1), code) && (await findFile(this.o.folder, metadataPath(name))) === undefined) {
          this.remotes.delete(path);
        }
      }
    }
  }
}
