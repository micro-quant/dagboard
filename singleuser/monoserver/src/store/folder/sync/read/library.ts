// A folder's sync, the library's name (read.ts, sync.ts): the name the sync keeps, from the user's
// settings and pyproject.toml, which side renamed it last, and the package's files moved to the
// folder of a new name. SyncLibrary is the first class SyncReader builds on.

import { libraryNames, readSettings, SETTINGS_FILE } from '@microquant/contracts/repo-layout';
import { UserSettingsSchema, type UserSettings } from '@microquant/contracts/shared/settings';
import { invalid } from '../../../../bundles/files.ts';
import { USER_SETTINGS } from '../../../../bundles/format.ts';
import {
  committedResults, decode, isLibraryName, LIBRARY_STYLE, libraryOf, PYPROJECT, readPyproject, repoBrickIds, WORKSPACE_LIBRARY,
} from '../../../../bundles/repo.ts';
import { SETTINGS_ID, stored } from '../../../../bundles/workspace.ts';
import type { ObjectRecord } from '../../../driver.ts';
import { findFile, listFiles, writeFile } from '../../handles.ts';
import { alsoNaming, fatal, SyncState } from '../state.ts';

export abstract class SyncLibrary extends SyncState {
  // The library's old name, whose package's files go to the folder of its new one, where a sync
  // that may stop for the user's word moves them only once it goes on: until then the folder's
  // files there are read as if moved (SyncFolderReader), so a sync that stops writes nothing
  protected moving?: string;

  // ** The library ** //

  // The library's name, from the user's settings and pyproject.toml, as the comment at the top says,
  // the package's files moved when the app renamed it, and the dagboards' and bricks' last states
  // forgotten where they named the old one
  protected async chooseLibrary(): Promise<void> {
    const user = await this.o.workingCopy.get(USER_SETTINGS, SETTINGS_ID);
    const own = user && stored(UserSettingsSchema, USER_SETTINGS, user.object);
    this.localLibrary = libraryOf(own, this.appLibraries);
    this.committed = committedResults(own);
    if (this.format4) {
      await this.chooseFormat4Library();
      return;
    }
    await this.readPyprojectFile();
    const last = this.base.get(PYPROJECT)?.meta;
    const named = this.pyproject?.library;
    this.library = named === undefined && last === undefined ? this.unnamedLibrary() : this.chosenName(named, last, own, user);
    this.relabel = (last !== undefined && last !== this.library) || (named !== undefined && named !== this.library);
    this.ids = repoBrickIds(this.library, this.appLibraries);
    this.readIds = alsoNaming(this.ids, [last, named].filter((name) => name !== undefined && name !== this.library && isLibraryName(name, this.appLibraries)) as string[]);
    await this.forgetOldName(last);
    await this.moveNamed(named);
  }

  // The name for a library that neither side names yet, as in an empty folder just chosen: the one
  // the sync's options give for it, where the user's settings name none either, and it can name one
  private unnamedLibrary(): string {
    const { library } = this.o;
    return this.localLibrary === WORKSPACE_LIBRARY && library !== undefined && isLibraryName(library, this.appLibraries) ? library : this.localLibrary;
  }

  // A folder in format 4, which the sync reads alone, names the library in its settings.json,
  // which wins, as it's the folder's own name for it
  private async chooseFormat4Library(): Promise<void> {
    this.library = (await this.format4Library()) ?? this.localLibrary;
    this.ids = repoBrickIds(this.library, this.appLibraries);
    this.readIds = this.ids;
  }

  // pyproject.toml's file, its text and the library it names, or the file skipped where it can't be
  // read or names a library the workspace can't have
  private async readPyprojectFile(): Promise<void> {
    const file = await findFile(this.o.folder, PYPROJECT);
    const blob = file && (await this.stat(file));
    if (file === undefined || blob === undefined) {
      return;
    }
    this.pyproject = { file, blob };
    try {
      this.pyproject.text = decode(PYPROJECT, new Uint8Array(await blob.arrayBuffer()));
      const { name } = readPyproject(this.pyproject.text);
      if (!isLibraryName(name, this.appLibraries)) {
        throw invalid(`${PYPROJECT} names the library ${JSON.stringify(name)}, which isn't a Python identifier, or is one of the app's libraries`);
      }
      this.pyproject.library = name;
    } catch (err) {
      fatal(err);
      this.skip(PYPROJECT);
    }
  }

  // The name the sync keeps, of the user's settings' and the one pyproject.toml names, given the one
  // the last sync kept. Where the folder renamed it, the folder's wins, unless the app renamed it
  // too, later. Settings that name no library have the default, which a folder's own name replaces.
  private chosenName(named: string | undefined, last: string | undefined, own: UserSettings | undefined, user: ObjectRecord | undefined): string {
    if (named === undefined || named === this.localLibrary || named === last) {
      return this.localLibrary;
    }
    const explicit = own?.siteAppearance?.styles?.[LIBRARY_STYLE] !== undefined;
    const appTime = this.localLibrary !== last && explicit ? Date.parse(user?.metadata.mtimeUtc ?? '') || 0 : 0;
    return appTime > this.pyproject!.blob.lastModified ? this.localLibrary : named;
  }

  // Where the library had another name at the last sync, the bricks' last states under it are
  // forgotten, so they merge as a first sync's do
  private async forgetOldName(last: string | undefined): Promise<void> {
    if (last === undefined || last === this.library) {
      return;
    }
    const forget = [...this.base.keys()].filter((path) => path.startsWith(`${last}/`));
    await this.record([], forget);
    forget.forEach((path) => this.base.delete(path));
  }

  // Where pyproject.toml names another library than the one the sync keeps, its package's files
  // move to the folder of the kept name: at once, or once the sync goes on where it stops for the
  // user's word first
  private async moveNamed(named: string | undefined): Promise<void> {
    if (named === undefined || named === this.library) {
      return;
    }
    if (this.o.review) {
      this.moving = named;
    } else {
      await this.moveLibrary(named, this.library);
    }
  }

  // The library a folder in format 4 names in its settings.json, or the default where it has none,
  // or undefined, skipping the file, where it can't be read or names one the workspace can't have
  private async format4Library(): Promise<string | undefined> {
    const file = await findFile(this.o.folder, SETTINGS_FILE);
    if (file === undefined) {
      return libraryNames().python;
    }
    const blob = await this.stat(file);
    if (blob === undefined) {
      return undefined;
    }
    try {
      const { python } = libraryNames(readSettings(new Uint8Array(await blob.arrayBuffer())));
      if (!isLibraryName(python, this.appLibraries)) {
        throw invalid(`${SETTINGS_FILE} names the library ${JSON.stringify(python)}, which is one of the app's libraries`);
      }
      return python;
    } catch (err) {
      fatal(err);
      this.skip(SETTINGS_FILE);
      return undefined;
    }
  }

  // The package's files, moved from the folder of its old name to its new one: a file the new one
  // has already stays where it is, and is skipped
  protected async moveLibrary(from: string, to: string): Promise<void> {
    const { folder } = this.o;
    for (const file of await listFiles(folder, from, true)) {
      const path = `${to}/${file.path.slice(from.length + 1)}`;
      const blob = await this.stat(file);
      if (blob === undefined) {
        continue;
      }
      this.check();
      try {
        if ((await findFile(folder, path)) !== undefined) {
          throw invalid(`${path} is there already`);
        }
        await writeFile(folder, path, new Uint8Array(await blob.arrayBuffer()));
        await file.parent.removeEntry(file.handle.name);
      } catch (err) {
        fatal(err);
        this.skip(file.path);
        continue;
      }
      this.report.written.push(path);
      this.report.removed.push(file.path);
    }
    await this.removeEmpty(from);
  }
}
