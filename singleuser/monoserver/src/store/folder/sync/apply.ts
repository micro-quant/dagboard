// A folder's sync, the steps that do what it decided (sync.ts): bring changes in, write and remove files, and record the states.
//
// Each step here does its awaits, writes, removes and records in the order the sync needs, with
// its parts in apply/: incoming.ts, what the working copy gets from the folder; outgoing.ts, what
// the folder gets and loses; recorded.ts, what the device records of the files in step; lock.ts,
// what the lock is made from; and derived.ts, SyncDeriver, the class SyncWriter builds on, which
// writes the files derived from the rest as the last step calls it to.

import { create } from '@bufbuild/protobuf';
import { lockedBrickIds } from '@microquant/contracts/dgb';
import { newestEnvironmentRelease } from '@microquant/contracts/repo-layout';
import { UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { MANIFEST_FILE, widgetFolderFiles } from '@microquant/contracts/widget-packages';
import { compare, invalid, sha256 } from '../../../bundles/files.ts';
import { USER_SETTINGS } from '../../../bundles/format.ts';
import { earlierReadmeTexts, GITIGNORE, gitignoreText, initPaths, LOCK, lockedWidget, lockFile, metadataPath, readMetadataFile, REPO_USER_SETTINGS, type LockedWidget } from '../../../bundles/repo.ts';
import { packAny, SETTINGS_ID, stored, withLibrary } from '../../../bundles/workspace.ts';
import { sameBytes } from '../../../bytes.ts';
import type { DataFile, ObjectKey, Put } from '../../driver.ts';
import { prepareRecord, type SaveRequest } from '../../object-store.ts';
import type { SyncedFile } from '../device.ts';
import { bytesOf, findFile, listFiles, writeFile, type FileState } from '../handles.ts';
import { DATA, fatal, type Local, type Part } from './state.ts';
import { SyncDeriver } from './apply/derived.ts';
import { brickSave, claimWidget, deletesOf, importedPath, incomingOf, keptAnywhere, saveOf, widgetsKept } from './apply/incoming.ts';
import { dagboardsKept, functionsOf, heldParts, pinningDagboard } from './apply/lock.ts';
import { inPlace, misplaced, removedFiles, widgetFilesGone, writesToFolder } from './apply/outgoing.ts';
import { objectsByPath, recordsInStep } from './apply/recorded.ts';

export abstract class SyncWriter extends SyncDeriver {
  // ** Doing it ** //

  // The folder's changes, in one commit, with the library's name when the folder renamed it, unless
  // another tab has changed one of them since the sync read it: then they wait for the next sync,
  // which finds both changes
  protected async bringIn(): Promise<void> {
    const { pulls, removals } = incomingOf(this.plan);
    const renamed = this.library !== this.localLibrary && !pulls.includes(REPO_USER_SETTINGS);
    if (pulls.length + removals.length === 0 && !renamed) {
      return;
    }
    const puts: (Put & { path?: string })[] = [];
    const data: DataFile[] = [];
    const kept = widgetsKept(this.locals, [...pulls, ...removals]);
    const replaced: ObjectKey[] = [];
    for (const path of [...pulls]) {
      const remote = this.remotes.get(path)!;
      try {
        if (!(await this.read(path, remote))) {
          throw invalid(`${path} can't be read`);
        }
        const part = remote.part!;
        if (part.kind === 'widget') {
          claimWidget(path, part, kept);
        }
        const save = await this.save(remote.part!, this.locals.get(path));
        if ('bytes' in save) {
          data.push(save);
        } else {
          const record = await prepareRecord(save, { registry: this.o.registry, author: this.o.author, now: this.o.now() });
          puts.push({ record, ifAbsent: !keptAnywhere(this.locals, record), path });
          const local = this.locals.get(path)?.key;
          if (local !== undefined && local.id !== record.id) {
            replaced.push(local);
          }
        }
      } catch (err) {
        fatal(err);
        pulls.splice(pulls.indexOf(path), 1);
        this.leave(path);
      }
    }
    // The folder's name for the library, in the user's settings
    const user = renamed ? await this.o.workingCopy.get(USER_SETTINGS, SETTINGS_ID) : undefined;
    if (renamed) {
      const own = user && stored(UserSettingsSchema, USER_SETTINGS, user.object);
      const save: SaveRequest = { type: USER_SETTINGS, id: SETTINGS_ID, object: packAny(UserSettingsSchema, USER_SETTINGS, withLibrary(own ?? create(UserSettingsSchema), this.library)) };
      puts.push({ record: await prepareRecord(save, { registry: this.o.registry, author: this.o.author, now: this.o.now() }), ifAbsent: user === undefined });
    }
    if (pulls.length + removals.length === 0 && !renamed) {
      return;
    }
    const deletes = deletesOf([...removals.map((path) => this.locals.get(path)!.key!), ...replaced], puts);
    this.check();
    const result = await this.o.commit(async () => {
      for (const path of [...pulls, ...removals]) {
        const local = this.locals.get(path);
        if (local?.key !== undefined && (await this.o.workingCopy.get(local.key.type, local.key.id))?.metadata.hash !== local.record?.metadata.hash) {
          return undefined;
        }
      }
      if (renamed && (await this.o.workingCopy.get(USER_SETTINGS, SETTINGS_ID))?.metadata.hash !== user?.metadata.hash) {
        return undefined;
      }
      if (data.length > 0) {
        const files = new Map((await this.o.workingCopy.dataFiles()).map(({ path, bytes }) => [`${DATA}${path}`, bytes]));
        for (const { path } of data) {
          const now = files.get(`${DATA}${path}`);
          if ((now && (await sha256(now))) !== this.locals.get(`${DATA}${path}`)?.hash) {
            return undefined;
          }
        }
      }
      return { puts: puts.map(({ record, ifAbsent }) => ({ record, ifAbsent })), deletes, data };
    });
    if (result === undefined || !result.ok) {
      this.report.deferred = true;
      pulls.forEach((path) => this.plan.set(path, 'leave'));
      removals.forEach((path) => this.plan.set(path, 'leave'));
      return;
    }
    result.saved.forEach((key) => this.o.heard({ event: 'update', ...key }));
    result.deleted.forEach((key) => this.o.heard({ event: 'delete', ...key }));
    const objects = objectsByPath(puts);
    const files: SyncedFile[] = pulls.map((path) => {
      const remote = this.remotes.get(path)!;
      this.synced.set(path, remote.part!);
      return this.state(path, remote.hash!, remote.blob, objects.get(path));
    });
    await this.record(files, removals);
    this.report.imported.push(...pulls.map((path) => importedPath(path, this.remotes.get(path)!)));
    this.report.deleted.push(...removals);
  }

  // The save, or the data file, that brings a folder's file into the working copy (saveOf). A brick
  // takes the metadata `.dagboard/bricks/` keeps for its code, or else its runtime reads it.
  protected async save(part: Part, local?: Pick<Local, 'record'>): Promise<SaveRequest | DataFile> {
    if (part.kind !== 'brick') {
      return saveOf(part, this.o, this.library, local);
    }
    const cached = await findFile(this.o.folder, metadataPath(part.name));
    const bytes = cached && await bytesOf(cached.handle);
    const metadata = (await readMetadataFile(bytes, part.code)) ?? (await this.o.repo.readMetadata(part.code));
    this.metadata.set(part.name, metadata);
    return brickSave(part, metadata);
  }

  protected async removeFromFolder(): Promise<void> {
    for (const [path, outcome] of this.plan) {
      if (outcome !== 'removeFolder' && outcome !== 'removeBoth') {
        continue;
      }
      const remote = this.remotes.get(path)!;
      // A widget's folder loses its widget's files, and the folder goes once nothing else is left there
      if (remote.files !== undefined && !(await this.read(path, remote))) {
        this.plan.set(path, 'leave');
        continue;
      }
      const files = removedFiles(remote);
      this.check();
      try {
        for (const file of [...files, remote.other]) {
          if (file !== undefined) {
            await file.parent.removeEntry(file.handle.name);
            this.report.removed.push(file.path);
          }
        }
      } catch (err) {
        fatal(err);
        this.leave(path);
        continue;
      }
      if (remote.files !== undefined) {
        await this.removeEmpty(path.slice(0, -1));
      }
      await this.record([], [path]);
    }
  }

  // The libraries the lock the sync writes gives commits, which the dagboards' files it writes name
  // those commits' bricks by: each library keeps the commit the folder's lock gave it while
  // a dagboard on either side, or a file the sync can't read, may still name it so, and otherwise
  // takes its one commit there. A sync another tab deferred writes no lock, so its files name only
  // the libraries the folder's lock has.
  protected async chooseLibraries(): Promise<void> {
    const { pinnedCommits } = this.o.repo;
    if (this.report.deferred || pinnedCommits === undefined) {
      this.libraries = [];
      this.writeIds = lockedBrickIds(this.ids, this.report.deferred ? this.folderPins : []);
      return;
    }
    const { dagboards, unread } = dagboardsKept(this.plan, this.locals, this.remotes);
    // A file it can't read may name any of the folder's lock's libraries
    const named = unread ? this.folderPins.filter(({ library }) => library !== undefined) : [];
    const pins = await pinnedCommits([...dagboards, ...named.map(pinningDagboard)], { previous: this.folderPins, taken: [this.library] });
    this.libraries = pins.filter(({ library }) => library !== undefined);
    this.writeIds = lockedBrickIds(this.ids, this.libraries);
  }

  // Each change of the working copy, recorded as it's written, and each file the folder has in step
  // but not where, or not as, the repo keeps it (misplaced)
  protected async writeToFolder(): Promise<void> {
    for (const [path, outcome] of [...this.plan].sort(([a], [b]) => compare(a, b))) {
      const remote = this.remotes.get(path);
      if (writesToFolder(outcome, misplaced(remote, () => this.placeOf(path)))) {
        const local = this.locals.get(path);
        const part = outcome === 'pull' ? remote!.part! : local!.part();
        const object = outcome === 'pull' ? this.recorded.get(path)?.object : local!.record?.metadata.hash;
        await this.place(path, part, outcome === 'pull' ? remote!.hash! : local!.hash, object);
        if (outcome !== 'pull') {
          this.plan.set(path, 'push');
        }
      }
    }
  }

  // Writes a path's file where the repo keeps it, unless the folder has it there already, removes
  // its other copies, and records it
  private async place(path: string, part: Part, hash: string, object?: string): Promise<void> {
    if (part.kind === 'widget') {
      return this.placeWidget(path, part, hash, object);
    }
    const remote = this.remotes.get(path);
    const target = this.placeOf(path);
    let blob = inPlace(remote, target, hash);
    try {
      if (blob === undefined) {
        this.check();
        blob = await writeFile(this.o.folder, target, this.partBytes(part, this.writeIds));
        this.report.written.push(target);
      }
      for (const file of [remote?.file, remote?.other]) {
        if (file !== undefined && file.path !== target) {
          this.check();
          await file.parent.removeEntry(file.handle.name);
          this.report.removed.push(file.path);
        }
      }
    } catch (err) {
      fatal(err);
      this.leave(path);
      return;
    }
    await this.record([this.state(path, hash, blob, object)]);
    this.synced.set(path, part);
  }

  // Writes a widget's files in its folder, but those the folder has as they are, and the files of
  // the widget it had there that this one doesn't name, removes its other copies, and records it.
  // A folder whose widget is this one already keeps its files as they are, such as its widget.json
  // as the author laid it out.
  private async placeWidget(path: string, part: Part & { kind: 'widget' }, hash: string, object?: string): Promise<void> {
    const remote = this.remotes.get(path);
    const inStep = remote?.files !== undefined && remote.hash === hash;
    if (remote?.files !== undefined && !inStep && !(await this.read(path, remote))) {
      this.plan.set(path, 'leave');
      return;
    }
    const files = inStep ? new Map<string, Uint8Array>() : widgetFolderFiles(part.pkg);
    const stale = widgetFilesGone(remote, inStep, files);
    let blob: FileState | undefined;
    try {
      for (const [file, bytes] of files) {
        const found = remote?.contents?.get(file);
        if (found === undefined || !sameBytes(found, bytes)) {
          this.check();
          await writeFile(this.o.folder, file, bytes);
          this.report.written.push(file);
        }
      }
      for (const file of [...stale, ...(remote?.other === undefined ? [] : [remote.other])]) {
        this.check();
        await file.parent.removeEntry(file.handle.name);
        this.report.removed.push(file.path);
      }
      const found = await listFiles(this.o.folder, path.slice(0, -1), true);
      const manifest = found.find((file) => file.path === `${path}${MANIFEST_FILE}`);
      blob = manifest && (await this.folderState(found, manifest));
    } catch (err) {
      fatal(err);
      this.leave(path);
      return;
    }
    if (blob !== undefined) {
      await this.record([this.state(path, hash, blob, object)]);
    }
    this.synced.set(path, part);
  }

  // The paths found in step, or both gone, as the last sync didn't leave them
  protected async recordInStep(): Promise<void> {
    const files: SyncedFile[] = [];
    const forget: string[] = [];
    for (const [path, outcome] of this.plan) {
      if (outcome === 'forget') {
        forget.push(path);
      } else if (outcome === 'none' || outcome === 'record') {
        const local = this.locals.get(path)!;
        const remote = this.remotes.get(path)!;
        const base = this.base.get(path);
        this.synced.set(path, local.part());
        const state = this.state(path, local.hash, remote.blob, local.record?.metadata.hash);
        if (recordsInStep(outcome, base, state)) {
          files.push(state);
        }
      }
    }
    if (files.length + forget.length > 0) {
      await this.record(files, forget);
    }
  }

  // What a folder in format 4, which the sync reads alone, gives of the files derived from the
  // rest, which the sync writes in format 3 alone: the commits it carries, and its lock's
  // environment release, as writeDerived() takes them
  protected async readDerived(): Promise<void> {
    await this.keepPinned();
    if (this.folderEnvironment !== undefined) {
      this.o.repo.keepEnvironment?.(this.folderEnvironment);
    }
  }

  // The files derived from the rest, each written when it changes: see the comment at the top. The
  // folder's files the sync left alone count as they are, so the lock and the bricks' metadata
  // describe what the folder holds.
  protected async writeDerived(): Promise<void> {
    const held = new Map(this.synced);
    for (const [path, remote] of this.remotes) {
      const outcome = this.plan.get(path);
      if (!held.has(path) && !remote.skipped && outcome !== 'removeFolder' && outcome !== 'removeBoth' && (await this.read(path, remote))) {
        held.set(path, remote.part!);
      }
    }
    const parts = heldParts(held.values(), this.synced, this.metadata, this.library);
    const { dagboards, bricks } = parts;
    const widgets: LockedWidget[] = [];
    for (const { pkg, ref } of parts.widgets) {
      widgets.push(await lockedWidget(pkg, ref));
    }
    const functions = functionsOf(bricks);
    const text = (value: string) => new TextEncoder().encode(value);
    // The commits the folder carries come in first, so the lock has their tags. Its libraries keep
    // the commits the dagboards' files were written with.
    await this.keepPinned();
    // A newer environment release the folder's lock pins moves the workspace's pin there, as does
    // any release for a workspace that pins none yet, after this sync, which keeps it meanwhile, so
    // the folder's lock never goes back
    if (this.folderEnvironment !== undefined) {
      this.o.repo.keepEnvironment?.(this.folderEnvironment);
    }
    const lock = await this.o.repo.lock(dagboards, functions, { previous: [...this.libraries, ...this.folderPins], taken: [this.library] });
    const environment = newestEnvironmentRelease([lock.environment, this.folderEnvironment].filter((release) => release !== undefined));
    const commits = await this.writePinned(lock.commits ?? []);
    await this.derive(LOCK, lockFile({ ...lock, ...(commits.length > 0 && { commits }), widgets, ...(environment !== undefined && { environment }) }), this.lock);
    await this.recordLibraries(commits);
    await this.writePyproject();
    await this.writeReadme({ library: this.library, repo: this.repo }, earlierReadmeTexts({ library: this.library, repo: this.repo }, this.o.drive));
    const gitignore = await findFile(this.o.folder, GITIGNORE);
    const ignoredText = gitignore === undefined ? '' : await this.text(gitignore);
    if (ignoredText !== undefined) {
      await this.derive(GITIGNORE, text(gitignoreText(ignoredText)), text(ignoredText));
    }
    const inits = new Set(initPaths(this.library, bricks.map(({ name }) => name)));
    for (const path of inits) {
      if ((await findFile(this.o.folder, path)) === undefined) {
        await this.derive(path, new Uint8Array());
      }
    }
    await this.removeEmptyPackages(inits);
    await this.writeMetadata(bricks);
  }
}
