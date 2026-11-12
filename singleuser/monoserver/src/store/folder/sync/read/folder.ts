// A folder's sync, what the folder holds (read.ts, sync.ts): its files where the repo keeps them,
// each with its state and, where that changed since the last sync, what it holds; its lock and the
// pins it gives; its conflict copies; each widget's folder, as one path; and the package files an
// earlier release kept, each by its widget's folder.

import { lockedBrickIds } from '@microquant/contracts/dgb';
import { MANIFEST_FILE, readPackageFile, REPO_WIDGETS, widgetFolder } from '@microquant/contracts/widget-packages';
import { invalid } from '../../../../bundles/files.ts';
import { LOCK, READ_FORMAT, readLock, REPO_FORMAT, repoWidgetName } from '../../../../bundles/repo.ts';
import { REPO_SOURCES } from '../../../../bundles/sources.ts';
import { isOwnManifest } from '../../../../widgets/created.ts';
import { findFile, listFiles, present, type FileState, type FolderFile } from '../../handles.ts';
import { DAGBOARDS, DATA, fatal, fold, foldersOf, librariesText, newer, PACKAGES, type Part, type Remote, SNAPSHOTS } from '../state.ts';
import { SyncFileReader } from './files.ts';

export abstract class SyncFolderReader extends SyncFileReader {
  // ** The folder ** //

  // The folder's files where the repo keeps them, its lock, and its conflict copies. A folder that
  // isn't there anymore stops the sync, before and after its listing, since its listing would be
  // empty: it was moved or deleted, and the working copy keeps the workspace.
  protected async readFolder(): Promise<void> {
    const { folder } = this.o;
    await present(folder);
    const lock = await findFile(folder, LOCK);
    const blob = lock && (await this.stat(lock));
    if (blob !== undefined) {
      this.lock = new Uint8Array(await blob.arrayBuffer());
      try {
        // A read-only sync reads a lock of format 4, which a sync that writes the folder refuses
        const lock = readLock(this.lock, this.o.readOnly === true ? READ_FORMAT : REPO_FORMAT);
        this.locked = new Map((lock.widgets ?? []).map((pin) => [pin.name, pin]));
        this.folderPins = lock.commits ?? [];
        this.folderEnvironment = lock.environment;
      } catch (err) {
        newer(folder, err);
        this.skip(LOCK);
      }
    }
    // The dagboards' files name a git library's brick by its library at the commit this lock gives it
    this.readIds = lockedBrickIds(this.readIds, this.folderPins);
    this.lockMoved = librariesText(this.folderPins) !== (this.base.get(LOCK)?.meta ?? '');
    // An upgrade's copies are in the report already
    this.conflictCopies = (await listFiles(folder, 'conflicts', true)).length - this.report.conflicts.length;
    // dagboards/ first, so that the results kept with a dagboard come before its snapshot elsewhere
    const [widgets, packages, ...lists] = await Promise.all([
      listFiles(folder, REPO_WIDGETS.slice(0, -1), true), listFiles(folder, PACKAGES.slice(0, -1), true),
      listFiles(folder, 'dagboards'), listFiles(folder, SNAPSHOTS.slice(0, -1)), listFiles(folder, '.dagboard/settings'), listFiles(folder, this.packageFolder, true),
      this.movingFiles(), listFiles(folder, 'data', true), findFile(folder, REPO_SOURCES).then((file) => (file === undefined ? [] : [file])),
    ]);
    await present(folder);
    // Each folder as the folder spells it, from every file listed, those the sync leaves alone too,
    // such as the package's __init__.py files, which keep a folder whose bricks went
    for (const file of [...widgets, ...packages, ...lists.flat()]) {
      foldersOf(file.path).forEach((path) => this.folders.set(fold(path), (this.folders.get(fold(path)) ?? new Set()).add(path)));
    }
    for (const file of lists.flat()) {
      const path = this.keyOf(file.path);
      const found = path === undefined ? undefined : this.remotes.get(path);
      if (path === undefined || found !== undefined) {
        if (found !== undefined) {
          found.other = file;
        }
        continue;
      }
      const blob = await this.stat(file);
      // The browser makes a file empty before writing it, so an empty one that wasn't synced is a
      // write stopped half-way, and isn't there yet. A data file can be empty, so it stays.
      if (blob === undefined || (blob.size === 0 && !path.startsWith(DATA) && !this.base.has(path))) {
        continue;
      }
      const remote: Remote = { file, blob };
      this.remotes.set(path, remote);
      const base = this.base.get(path);
      const dagboard = path.startsWith(DAGBOARDS);
      if (base !== undefined && file.path === this.placeOf(path) && base.lastModified === blob.lastModified && base.size === blob.size
        && !(dagboard && (this.relabel || this.lockMoved))) {
        remote.hash = base.hash;
      } else {
        await this.read(path, remote);
      }
    }
    await this.readWidgets(widgets);
    await this.readPackages(packages);
  }

  // The package's files in the folder of the library's old name, at their paths in its new one's,
  // where the sync moves them once it goes on (SyncReader.moveDeferred), but for those the new one
  // has already, which stay where they are
  private async movingFiles(): Promise<FolderFile[]> {
    const from = this.moving;
    if (from === undefined) {
      return [];
    }
    const there = new Set((await listFiles(this.o.folder, this.library, true)).map(({ path }) => path));
    return (await listFiles(this.o.folder, from, true))
      .map((file) => ({ ...file, path: `${this.library}/${file.path.slice(from.length + 1)}` }))
      .filter(({ path }) => !there.has(path));
  }

  // Each widget's folder, `widgets/<type>/` with its widget.json, as one path, with all its files,
  // whose latest change and total size are its state: the folder's other files, such as its src/,
  // count there too, though only its widget's change it. A folder without one is the folder's own.
  private async readWidgets(files: FolderFile[]): Promise<void> {
    const folders = new Map<string, FolderFile[]>();
    for (const file of files) {
      const path = file.path.split('/').slice(0, 2).join('/') + '/';
      if (this.keyOf(path) === path) {
        folders.set(path, [...(folders.get(path) ?? []), file]);
      }
    }
    for (const [path, found] of folders) {
      const manifest = found.find((file) => file.path === `${path}${MANIFEST_FILE}`);
      if (manifest === undefined) {
        continue;
      }
      const blob = await this.folderState(found, manifest);
      if (blob === undefined) {
        this.leave(path);
        continue;
      }
      // An empty widget.json that wasn't synced is a write stopped half-way, as a file's is
      if (blob.empty && !this.base.has(path)) {
        continue;
      }
      const remote: Remote = { file: manifest, blob, files: found };
      this.remotes.set(path, remote);
      const base = this.base.get(path);
      if (base !== undefined && base.lastModified === blob.lastModified && base.size === blob.size) {
        remote.hash = base.hash;
      } else {
        await this.read(path, remote);
      }
    }
  }

  // A widget's folder's state: its files' latest change and their total size, with its widget.json's
  // contents, and whether that's empty. Undefined when one of them can't be read.
  protected async folderState(files: FolderFile[], manifest: FolderFile): Promise<(FileState & { empty: boolean }) | undefined> {
    const states = await Promise.all(files.map((file) => this.stat(file)));
    if (states.some((state) => state === undefined)) {
      return undefined;
    }
    const own = states[files.indexOf(manifest)]!;
    return {
      lastModified: Math.max(...states.map((state) => state!.lastModified)), size: states.reduce((sum, state) => sum + state!.size, 0),
      arrayBuffer: () => own.arrayBuffer(), empty: own.size === 0,
    };
  }

  // The package files an earlier release kept, `.dagboard/widgets/<name>.tgz`, each read as its
  // widget, by its widget's folder, where it goes. One whose widget's folder the folder has already
  // goes as that folder's other copy. A file elsewhere there is the folder's own.
  private async readPackages(files: FolderFile[]): Promise<void> {
    for (const file of files) {
      const name = repoWidgetName(file.path);
      if (name === undefined) {
        continue;
      }
      this.packages.add(file.path);
      const blob = await this.stat(file);
      if (blob === undefined || (blob.size === 0 && !this.base.has(file.path))) {
        continue;
      }
      let part: Part & { kind: 'widget' };
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const { pin, size, pkg } = await readPackageFile(bytes);
        if (pin.name !== name) {
          throw invalid(`${file.path} holds the widget package ${pin.name}, which an earlier release kept in ${PACKAGES}${pin.name}.tgz`);
        }
        // With the reference the lock gives it, when the lock pins this file
        const locked = this.locked.get(pin.name);
        const ref = locked?.version === pin.version && locked.sha256 === pin.sha256 ? locked.ref : undefined;
        part = { kind: 'widget', pkg, pin, size, file: bytes, ...(ref !== undefined && { ref }), ...(isOwnManifest(pkg.manifest) && { own: true }) };
      } catch (err) {
        fatal(err);
        this.skip(file.path);
        continue;
      }
      const path = widgetFolder(part.pkg.manifest.widget.subType);
      const found = this.remotes.get(path);
      if (found !== undefined) {
        found.other = file;
        continue;
      }
      this.remotes.set(path, { file, blob, part, bytes: part.file, contents: new Map([[file.path, part.file]]), hash: await this.hashOf(part) });
    }
  }
}
