// The undo of a folder's sync that the user confirmed (sync.ts), which brings back into the working
// copy what that sync deleted or replaced there, from the copies it kept in `conflicts/<time>/`, in
// one commit. The sync that follows writes them back to the folder, as the user's own changes.
//
// A path the working copy changed since that sync, or whose copy is gone or can't be read, stays as
// it is, and is skipped, so the undo never replaces the user's newer work. The folder's versions of
// the files it brings back, which that sync had brought in, are copied to `conflicts/<time>/` first,
// as a conflict's loser is, since the sync that follows writes the old versions over them.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { REPO_WIDGETS } from '@microquant/contracts/widget-packages';
import { sha256 } from '../../../bundles/files.ts';
import { readOwnWidget, repoBrickIds, resultsPath, titleOf } from '../../../bundles/repo.ts';
import type { DataFile, ObjectKey, ObjectRecord, Put } from '../../driver.ts';
import { prepareRecord } from '../../object-store.ts';
import type { KeptPath, KeptSync } from '../device.ts';
import { bytesOf, findFile, listFiles, present, writeFile, type FolderFile } from '../handles.ts';
import { SyncWriter } from './apply.ts';
import { DATA, fatal, keptPlace, keyOfPart, type Part, SNAPSHOTS, type SyncOptions, type SyncReport } from './state.ts';

/**
 * Brings back into the working copy what the confirmed sync `kept` deleted or replaced there: the
 * report's `restored` names the paths it brought back, and `skipped` those it left as they are.
 * Rejects with ABORTED, having changed nothing in the working copy, when another tab changed one
 * of them while it read the copies.
 */
export function undoSync(options: SyncOptions, kept: KeptSync): Promise<SyncReport> {
  return new Undo(options).run(kept);
}

// A path to bring back: its copy, and what the working copy has at its key now
interface Restoring {
  entry: KeptPath;
  part: Part;
  key?: ObjectKey;
  now?: ObjectRecord;
}

class Undo extends SyncWriter {
  async run(kept: KeptSync): Promise<SyncReport> {
    const { folder } = this.o;
    await present(folder);
    // The copies name the library's bricks as the sync that kept them did
    this.library = kept.library;
    this.ids = repoBrickIds(kept.library, this.appLibraries);
    this.readIds = this.ids;
    const restoring: Restoring[] = [];
    for (const entry of kept.paths) {
      const part = await this.copyOf(kept.stamp, entry);
      const key = part && keyOfPart(part);
      const now = key && (await this.o.workingCopy.get(key.type, key.id));
      if (part === undefined || !(await this.unchanged(entry, key, now))) {
        this.skip(entry.path);
        continue;
      }
      restoring.push({ entry, part, ...(key !== undefined && { key }), ...(now !== undefined && { now }) });
    }
    this.report.restored = [];
    if (restoring.length === 0) {
      return this.report;
    }
    const puts: Put[] = [];
    const deletes: ObjectKey[] = [];
    const data: DataFile[] = [];
    for (const restore of [...restoring]) {
      const { entry, part, key, now } = restore;
      try {
        // A brick's metadata, as its runtime reads it, where the folder's is gone
        const save = await this.save(part, now && { record: now });
        if ('bytes' in save) {
          data.push(save);
          continue;
        }
        puts.push({ record: await prepareRecord(save, { registry: this.o.registry, author: this.o.author, now: this.o.now() }), ifAbsent: now === undefined });
      } catch (err) {
        fatal(err);
        restoring.splice(restoring.indexOf(restore), 1);
        this.skip(entry.path);
        continue;
      }
      // A widget whose package that sync replaced with another's has that one's key there
      const left = entry.left?.key;
      if (left !== undefined && key !== undefined && (left.type !== key.type || left.id !== key.id)) {
        deletes.push(left);
      }
    }
    if (restoring.length === 0) {
      return this.report;
    }
    await this.keepFolderVersions(restoring.filter(({ entry }) => entry.left !== undefined).map(({ entry }) => entry.path));
    if (this.report.conflicts.length > 0) {
      await this.o.copied?.();
    }
    this.check();
    const result = await this.o.commit(async () => {
      for (const { entry, key, now } of restoring) {
        const current = key && (await this.o.workingCopy.get(key.type, key.id));
        if (current?.metadata.hash !== now?.metadata.hash || !(await this.unchanged(entry, key, current))) {
          return undefined;
        }
      }
      return { puts, deletes, data };
    });
    if (result === undefined || !result.ok) {
      throw new RpcError(Code.ABORTED, 'The workspace changed in another tab while the last sync was being undone: undo it again');
    }
    result.saved.forEach((key) => this.o.heard({ event: 'update', ...key }));
    result.deleted.forEach((key) => this.o.heard({ event: 'delete', ...key }));
    this.report.restored = restoring.map(({ entry }) => entry.path);
    return this.report;
  }

  // What the copy of a path holds, read as the folder's file at its path is, or undefined when it's
  // gone or can't be read
  private async copyOf(stamp: string, { path, ref }: KeptPath): Promise<Part | undefined> {
    const { folder } = this.o;
    const prefix = `conflicts/${stamp}/`;
    try {
      if (path.startsWith(REPO_WIDGETS)) {
        // A widget's folder: the files its package has, as the sync copied them
        const files = await listFiles(folder, `${prefix}${path.slice(0, -1)}`, true);
        if (files.length === 0) {
          return undefined;
        }
        const contents = new Map<string, Uint8Array>();
        for (const file of files) {
          contents.set(file.path.slice(prefix.length), await bytesOf(file.handle));
        }
        const { pin, size, pkg, file, own } = await readOwnWidget(contents, path);
        return { kind: 'widget', pkg, pin, size, file, ...(own === true ? { own } : ref !== undefined && { ref }) };
      }
      const place = keptPlace(path);
      const file = await findFile(folder, `${prefix}${place}`);
      return file && (await this.readFile(path, place, await bytesOf(file.handle)));
    } catch (err) {
      fatal(err);
      return undefined;
    }
  }

  // Whether the working copy has at a path what the confirmed sync left there: nothing where it
  // deleted it, and else the object it brought in, or the data file
  private async unchanged({ path, left }: KeptPath, key: ObjectKey | undefined, now: ObjectRecord | undefined): Promise<boolean> {
    if (left === undefined) {
      return now === undefined;
    }
    if (key === undefined) {
      const name = path.slice(DATA.length);
      const file = (await this.o.workingCopy.dataFiles()).find((data) => data.path === name);
      return file !== undefined && (await sha256(file.bytes)) === left.hash;
    }
    const there = left.key === undefined || (left.key.type === key.type && left.key.id === key.id)
      ? now : await this.o.workingCopy.get(left.key.type, left.key.id);
    // A widget's package that sync replaced with another's leaves the old one's key free
    return there?.metadata.hash === left.hash && (there === now || now === undefined);
  }

  // A copy of the folder's files at these paths, in conflicts/<time>/, before the sync that follows
  // writes the working copy's versions over them
  private async keepFolderVersions(paths: string[]): Promise<void> {
    const { folder } = this.o;
    for (const path of paths) {
      let files: FolderFile[];
      if (path.startsWith(REPO_WIDGETS)) {
        files = await listFiles(folder, path.slice(0, -1), true);
      } else {
        const title = path.startsWith(SNAPSHOTS) ? titleOf(path) : undefined;
        const places = [path, ...(title === undefined ? [] : [resultsPath(title)])];
        files = (await Promise.all(places.map((place) => findFile(folder, place)))).filter((file) => file !== undefined);
      }
      for (const file of files) {
        const bytes = await this.bytes(file);
        if (bytes === undefined) {
          continue;
        }
        const copy = `conflicts/${this.stamp}/${path.startsWith(SNAPSHOTS) ? keptPlace(path) : file.path}`;
        this.check();
        await writeFile(folder, copy, bytes);
        this.report.conflicts.push(copy);
      }
    }
  }
}
