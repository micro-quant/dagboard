// A folder's sync, what one of the folder's files holds (read.ts, sync.ts): the path it's synced
// by, where the repo keeps it, and the part it holds, read and hashed once, with a widget's folder
// read as one, from its widget.json and the files it names. A file that can't be read is skipped.

import { PYTHON_BRICKS_FOLDER } from '@microquant/contracts/repo-layout';
import { REPO_WIDGETS, widgetFilesSha256 } from '@microquant/contracts/widget-packages';
import { invalid } from '../../../../bundles/files.ts';
import {
  brickOfPath, decode, readDgbFile, readOwnWidget, readSettingFile, readSnapshotFile, REPO_APPEARANCE, REPO_USER_SETTINGS, repoSnapshotPath, titleOf,
} from '../../../../bundles/repo.ts';
import { readSourcesFile, REPO_SOURCES } from '../../../../bundles/sources.ts';
import { SETTINGS_ID, withBrowserStyles } from '../../../../bundles/workspace.ts';
import { sameBytes } from '../../../../bytes.ts';
import { bytesOf } from '../../handles.ts';
import { DAGBOARDS, DATA, fatal, type Part, type Remote, SNAPSHOTS } from '../state.ts';
import { SyncLibrary } from './library.ts';

export abstract class SyncFileReader extends SyncLibrary {
  // ** What a file holds ** //

  // The path a folder's file is synced by: its own, but for a snapshot, which is by its place in
  // `.dagboard/snapshots/` wherever it's kept. Undefined for a file the repo doesn't keep there.
  protected keyOf(path: string): string | undefined {
    if (path.startsWith(DAGBOARDS)) {
      const title = path.endsWith('.dgb') ? undefined : titleOf(path);
      // A .dgb file is checked as it's read, so a misnamed one is skipped rather than left out
      return path.endsWith('.dgb') ? path : title === undefined ? undefined : repoSnapshotPath(title);
    }
    if (path.startsWith(SNAPSHOTS)) {
      return titleOf(path) === undefined ? undefined : path;
    }
    // A brick in format 4's package folder is synced by its path in format 3's, which the folder
    // isn't listed in then
    const key = this.format4 && path.startsWith(`${PYTHON_BRICKS_FOLDER}/${this.library}/`) ? path.slice(PYTHON_BRICKS_FOLDER.length + 1) : path;
    if (key.startsWith(`${this.library}/`)) {
      return brickOfPath(key.slice(this.library.length + 1)) === undefined ? undefined : key;
    }
    if (path.startsWith(REPO_WIDGETS)) {
      // A widget's folder, which is synced as one
      return /^widgets\/[^/]+\/$/.test(path) ? path : undefined;
    }
    return path === REPO_USER_SETTINGS || path === REPO_APPEARANCE || path === REPO_SOURCES || path.startsWith(DATA) ? path : undefined;
  }

  // The file's contents as of `stat`, and what they hold: false for one that can't be read
  protected async read(path: string, remote: Remote): Promise<boolean> {
    if (remote.part !== undefined || remote.skipped) {
      return !remote.skipped;
    }
    try {
      const bytes = new Uint8Array(await remote.blob.arrayBuffer());
      const part = remote.files === undefined ? await this.readFile(path, remote.file.path, bytes) : await this.readWidget(path, remote, bytes);
      remote.bytes = bytes;
      remote.part = part;
      remote.hash = await this.hashOf(part);
      remote.stale = this.relabel && part.kind === 'dagboard' && !sameBytes(this.partBytes(part), bytes);
      return true;
    } catch (err) {
      fatal(err);
      remote.skipped = true;
      this.skip(remote.files === undefined ? remote.file.path : path);
      return false;
    }
  }

  // What a folder's file holds. Throws for one that can't be read.
  protected async readFile(path: string, place: string, bytes: Uint8Array): Promise<Part> {
    if (path.startsWith(DAGBOARDS)) {
      const { id, dagboard, searchMetadata } = readDgbFile(place, bytes, this.readIds, this.o.now());
      return { kind: 'dagboard', id, dagboard, searchMetadata };
    }
    if (path.startsWith(SNAPSHOTS)) {
      const { title, snapshot } = readSnapshotFile(place, bytes);
      return { kind: 'snapshot', id: title, snapshot };
    }
    if (path.startsWith(DATA)) {
      return { kind: 'data', path: path.slice(DATA.length), bytes };
    }
    if (path === REPO_SOURCES) {
      return { kind: 'sources', sources: readSourcesFile(bytes) };
    }
    if (path === REPO_USER_SETTINGS || path === REPO_APPEARANCE) {
      const setting = readSettingFile(path, bytes);
      if (setting.id !== SETTINGS_ID) {
        throw invalid(`${path} holds the settings kept under ${JSON.stringify(setting.id)}, and the app keeps its own under ${SETTINGS_ID}`);
      }
      // Whatever the file says of this browser's export reminder, the browser's stays
      return setting.kind === 'user' ? { ...setting, userSettings: withBrowserStyles(setting.userSettings) } : setting;
    }
    return { kind: 'brick', name: brickOfPath(path.slice(this.library.length + 1))!, code: decode(path, bytes) };
  }

  // A widget's folder, from its widget.json's bytes and the files it names, packed as the app
  // installs it, with the reference the lock gives its files. Throws for one that can't be read.
  private async readWidget(path: string, remote: Remote, manifest: Uint8Array): Promise<Part> {
    const named = new Set<string>();
    try {
      const { script, stylesheet } = JSON.parse(new TextDecoder().decode(manifest)) as Record<string, unknown>;
      [script, stylesheet].forEach((name) => typeof name === 'string' && named.add(`${path}${name}`));
    } catch {
      // readOwnWidget says why
    }
    const contents = new Map([[remote.file.path, manifest]]);
    for (const file of remote.files!) {
      if (named.has(file.path)) {
        contents.set(file.path, await bytesOf(file.handle));
      }
    }
    const { pin, size, pkg, file, own } = await readOwnWidget(contents, path);
    remote.contents = contents;
    const locked = this.locked.get(pin.name);
    const ref = locked?.ref !== undefined && locked.version === pin.version && locked.sha256 === (await widgetFilesSha256(pkg)) ? locked.ref : undefined;
    return { kind: 'widget', pkg, pin, size, file, ...(ref !== undefined && { ref }), ...(own === true && { own }) };
  }
}
