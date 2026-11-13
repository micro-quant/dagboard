// A folder's sync, what the working copy holds (read.ts, sync.ts): its objects and data files that
// the repo keeps, each by the path the folder keeps it at, with what it holds decoded only when it
// changed since the last sync, or the sync needs it. A record the repo refuses is left alone.

import type { BundleSearchMetadata } from '@microquant/contracts/bundles';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { readPackageFile, sha256Hex, widgetFolder } from '@microquant/contracts/widget-packages';
import { invalid, sha256 } from '../../../../bundles/files.ts';
import { APPEARANCE, USER_SETTINGS } from '../../../../bundles/format.ts';
import { brickPath, dgbPath, refOf, REPO_APPEARANCE, REPO_USER_SETTINGS, repoSnapshotPath, sharesNothing } from '../../../../bundles/repo.ts';
import { REPO_SOURCES, SOURCES, storedSources } from '../../../../bundles/sources.ts';
import { DAGBOARD, SETTINGS_ID, sharedSettings, SNAPSHOT, stored } from '../../../../bundles/workspace.ts';
import { FUNCTION_INFO } from '../../../../registry/registry.ts';
import { storedWidget, WIDGET_TYPE, widgetKey } from '../../../../widgets/installed.ts';
import type { ObjectRecord } from '../../../driver.ts';
import { ignored } from '../../handles.ts';
import { DAGBOARDS, DATA, type Part } from '../state.ts';
import { SyncFolderReader } from './folder.ts';

export abstract class SyncCopyReader extends SyncFolderReader {
  // ** The working copy ** //

  // The working copy's objects and data files that the repo keeps
  protected async readWorkingCopy(): Promise<void> {
    const copy = this.o.workingCopy;
    const [dagboards, snapshots, functions, user, appearance, sources, data, structs] = await Promise.all([
      copy.list(DAGBOARD), copy.list(SNAPSHOT), copy.list(FUNCTION_INFO), copy.get(USER_SETTINGS, SETTINGS_ID), copy.get(APPEARANCE, SETTINGS_ID),
      copy.get(SOURCES.type, SOURCES.id), copy.dataFiles(), copy.list(WIDGET_TYPE),
    ]);
    for (const record of dagboards) {
      await this.addRecord(dgbPath(record.id), record, true, () => {
        const dagboard = stored(DagboardSchema, DAGBOARD, record.object);
        return dagboard && { kind: 'dagboard', id: record.id, dagboard, searchMetadata: record.metadata.searchMetadata as BundleSearchMetadata | null ?? null };
      });
    }
    for (const record of snapshots) {
      await this.addRecord(repoSnapshotPath(record.id), record, false, () => {
        const snapshot = stored(DagResultsSchema, SNAPSHOT, record.object);
        return snapshot && { kind: 'snapshot', id: record.id, snapshot };
      });
    }
    for (const record of functions) {
      let path: string;
      try {
        path = brickPath(this.library, record.id);
      } catch {
        this.skip(`_private/${record.id}`);
        continue;
      }
      await this.addRecord(path, record, true, () => {
        const info = stored(FunctionInfoSchema, FUNCTION_INFO, record.object);
        if (info?.metadata !== undefined) {
          this.metadata.set(record.id, info.metadata);
        }
        return info && { kind: 'brick', name: record.id, code: info.code };
      });
    }
    if (user !== undefined && !this.noSettingsFile(user)) {
      await this.addRecord(REPO_USER_SETTINGS, user, false, () => {
        const userSettings = stored(UserSettingsSchema, USER_SETTINGS, user.object);
        return userSettings && { kind: 'user', id: SETTINGS_ID, userSettings: sharedSettings(userSettings) };
      });
    }
    if (appearance !== undefined) {
      await this.addRecord(REPO_APPEARANCE, appearance, false, () => {
        const look = stored(AppearanceSchema, APPEARANCE, appearance.object);
        return look && { kind: 'appearance', id: SETTINGS_ID, appearance: look };
      });
    }
    if (sources !== undefined) {
      await this.addRecord(REPO_SOURCES, sources, false, () => ({ kind: 'sources', sources: storedSources(sources.object) }));
    }
    // The widget packages, each by its widget's folder, and left alone when its file isn't the one
    // its pin names
    const prefix = widgetKey('').id;
    for (const record of structs.filter(({ id }) => id.startsWith(prefix))) {
      let part: Part & { kind: 'widget' };
      try {
        const { record: { name, version, sha256, size, ref, own }, file } = storedWidget(record.object, record.id);
        const { pkg } = await readPackageFile(file);
        const from = own === true ? undefined : refOf({ name, version }, ref);
        part = { kind: 'widget', pkg, pin: { name, version, sha256 }, size, file, ...(from !== undefined && { ref: from }), ...(own === true && { own }) };
      } catch {
        this.skip(record.id);
        continue;
      }
      const path = widgetFolder(part.pkg.manifest.widget.subType);
      await this.addRecord(path, record, true, () => part);
      // Checked once it changes: the file the last sync wrote was
      const local = this.locals.get(path);
      if (local !== undefined && local.hash !== this.base.get(path)?.hash && (await sha256Hex(part.file)) !== part.pin.sha256) {
        this.locals.delete(path);
        this.leave(path);
      }
    }
    for (const { path: name, bytes } of data) {
      if (name.split('/').some(ignored)) {
        continue;
      }
      const part: Part = { kind: 'data', path: name, bytes };
      this.locals.set(`${DATA}${name}`, { part: () => part, hash: await sha256(bytes) });
    }
  }

  // Whether the user's settings make no settings file: they hold only the device's settings, and
  // the library's name, which pyproject.toml keeps, and neither the folder nor the last sync has
  // the file. A browser that keeps its own theme or tips, or a sync that has just named the
  // library, so doesn't add a file that holds nothing; one the folder has keeps in step, so the
  // favourites a device removes go from it too.
  private noSettingsFile(user: ObjectRecord): boolean {
    if (this.remotes.has(REPO_USER_SETTINGS) || this.base.has(REPO_USER_SETTINGS)) {
      return false;
    }
    const userSettings = stored(UserSettingsSchema, USER_SETTINGS, user.object);
    return userSettings !== undefined && sharesNothing(userSettings);
  }

  // A record as the part it holds, which is encoded only when it changed since the last sync,
  // unless `eager`: the derived files need dagboards and bricks. A record that holds no part, or
  // one the repo refuses, is left alone.
  private async addRecord(path: string, record: ObjectRecord, eager: boolean, decode: () => Part | undefined): Promise<void> {
    const base = this.base.get(path);
    const unchanged = base?.object !== undefined && base.object === record.metadata.hash && !(path.startsWith(DAGBOARDS) && this.relabel);
    let part: Part | undefined;
    const decoded = (): Part => {
      part ??= decode();
      if (part === undefined) {
        throw invalid(`${path} holds nothing the repo keeps`);
      }
      return part;
    };
    let hash: string;
    try {
      if (unchanged) {
        hash = base.hash;
        if (eager) {
          decoded();
        }
      } else {
        hash = await this.hashOf(decoded());
      }
    } catch {
      this.leave(path);
      return;
    }
    this.locals.set(path, { key: { type: record.type, id: record.id }, record, part: decoded, hash, time: Date.parse(record.metadata.mtimeUtc ?? '') || 0 });
  }
}
