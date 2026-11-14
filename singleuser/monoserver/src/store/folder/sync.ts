// A folder's sync: it keeps the folder the user chose in step with the working copy,
// in the workspace's repo layout, bundle format 3 (repo.ts), so git can keep the folder as
// it is, and the folder zipped is an export of the workspace, but for the backup that an export's
// lock says it is.
//
// Each file is compared with the state both sides had at the last sync, which the device keeps
// (device.ts): the hash of the file the sync writes for what it holds, so the two sides compare by
// content. The side that changed since then wins. When both changed, differently, the newer wins,
// the object's mtime against the file's, and the other is copied to `conflicts/<time>/<path>`,
// which git and imports leave out. A delete against a change keeps the change. A data file removed
// from the folder comes back, since the store can't delete data files. A file the sync can't read
// stays where it is, and is skipped, as a brick is whose runtime can't read it, until it's fixed.
// A dagboard's snapshot follows its dagboard, so a snapshot always matches its DAG, and is
// kept in `dagboards/` with it or in `.dagboard/snapshots/`, as the user's settings say.
// A dagboard the folder changes or removes without its snapshot, as a git pull or the account's
// tools leave it, loses its snapshot on both sides.
// The package's modules that aren't bricks, such as helpers, are the folder's alone. Where the
// dagboards from outside came from, `.dagboard/sources.json`, syncs as the user's settings do.
// Each widget installed, the workspace's own and those from outside alike, is
// its folder, `widgets/<type>/`, as an export has it: its widget.json and the script and
// stylesheet it names, which sync as one, by the SHA-256 of those files. The folder's other files
// there, such as the author's src/, are its own. The lock pins a widget from npm by those files,
// with its reference there. One the folder brings in is packed and checked as an install
// does, with the reference the lock gives its files, as the workspace's own when its scope and
// repository say so (widgets/created.ts), and waits, skipped, while its widget's type is a built-in
// widget's or another package's, or its package's name another type's. An earlier release kept
// each as its package file, `.dagboard/widgets/<name>.tgz`, which a sync moves to its folder, as
// the last sync left it, so a change on one side since still counts.
//
// The git libraries' commits the dagboards pin are in the lock, and the folder carries no other
// library's code: each browser fetches a repo's commit from its repo when a dagboard opens it, and
// keeps it, so it runs from there when the repo can't be reached. The user's own commits, which no
// repo has, are the one exception: each is a ref of the git that keeps the folder, beside its
// branch (sources/git-fork-refs.ts), back to the repo's commit each starts on, with each commit's
// tree in the lock: in a repo on a git server, on GitHub or on GitLab, and in the `.git` of a folder
// on the device or in a drive. A ref moves before the branch's commit, and goes once no dagboard
// pins its fork. An empty repo on GitHub or GitLab, which takes no ref before it has a commit,
// gets its README first. Only where no ref can keep a fork, as where the git refuses the refs, or
// a folder on the device has no `.git` the app keeps, does the folder carry its git objects in
// `.dagboard/git/forks.pack` instead, written from the workspace's git objects with the lock, so
// a commit no dagboard pins leaves it. A pack an earlier release wrote is read, and goes once the
// refs carry its forks: they come in first, as at a first sync with the refs. Each commit the
// lock pins that the workspace doesn't keep comes in first, with a pin the user trusts, as their own
// backup's import writes it: one the pack carries checked against its SHA-1s. The pack of every
// commit an earlier release wrote, `.dagboard/git/pinned.pack`, is read once in the same way, and removed.
//
// The workspace's library names the package's folder, and its bricks in the dagboards' files: the
// user's settings name it in the app, and pyproject.toml in the folder. When one side renamed it
// since the last sync, the other takes the new name: a rename in the app moves the package's files
// to their new folder, and rewrites the dagboards' files. Where neither side names it yet, as in an
// empty folder just chosen, it takes the name the sync is given, if any, such as a new workspace's
// from the folder's name. The files the sync derives from the rest,
// the lock, the bricks' metadata, pyproject.toml's library, .gitignore's lines and the package's
// __init__.py files, are written last, and only when they change. So is the README, written in a
// folder that has none at its first sync and kept in step with the library and the repo the
// folder is pushed to, until the user changes it.
//
// A folder in workspace format 4 (store/folder/format.ts), which this release reads and doesn't
// write, is refused, as a newer release's is, but by a read-only sync, as a source's is, which
// reads its library from its settings.json and its package's files from
// `logicbricks/python/<library>/`, by their paths in this layout, and writes nothing derived.
//
// A folder in the earlier releases' layout, bundle format 1, which has a manifest.json, waits for
// the user's word. Then the sync brings in what the folder changed since this device's last sync,
// where the working copy didn't change it too, copies format 1's files to `conflicts/<time>/`,
// removes them, and syncs the folder as a first sync does.
//
// A sync whose plan would delete in the working copy what the folder no longer has, which the user
// didn't delete in the browser, or replace more than SYNC_REPLACE_LIMIT of its files with the
// folder's, stops before it writes anything and waits for the user's word, which the folder's status
// asks for: a folder that kept its pyproject.toml and lost the rest, as a commit from elsewhere can
// leave it, would otherwise empty the browser. Once the user agrees, the sync copies what it deletes
// and replaces to `conflicts/<time>/` first. A folder emptied, or without its pyproject.toml, is
// merged as at a first sync, so it gets the workspace back and deletes nothing.
//
// The first sync with a folder, from when the user chose it, stops the same way, with what it would
// add to the folder and to the working copy, even though it deletes nothing, so the user sees what
// the merge does before it's done. Once they agree, it goes on as any first sync does. A folder in
// format 1's layout asks only for its upgrade, which says what it does to the folder's files.
// A folder that keeps another workspace, where both sides have dagboards, bricks, widgets or data
// files and none is the same on both, isn't merged: the review names each side's workspace, and
// the user keeps one. Keeping the working copy's writes it over the folder's, whose files it
// replaces or removes are copied to `conflicts/<time>/` first. Keeping the folder's replaces the
// working copy's, which is copied there first, as a confirmed sync's deletes are, with its undo.
//
// A sync the user confirmed that deletes or replaces is kept, with what it left at each path it
// deleted or replaced, so the user can undo it, until the next such sync they confirm: the undo
// (sync/undo.ts) brings the copies back.
//
// The user can instead keep the working copy's side of all the review names: the sync then writes
// those to the folder, as a first sync would, the folder's versions it replaces copied to
// `conflicts/<time>/` first, as a conflict's loser is, so the next sync has nothing to ask.
//
// Each step records what it did as it goes, and two sides found with the same content are in step,
// so a sync stopped half-way leaves nothing to undo: the next one carries on.

import type { BundleSearchMetadata } from '@microquant/contracts/bundles';
import type { SyncChange, SyncReview } from '@microquant/contracts/storage';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { sha256 } from '../../bundles/files.ts';
import { APPEARANCE, MANIFEST, manifestSearchMetadata, partFile, readPart, USER_SETTINGS, type BundlePart } from '../../bundles/format.ts';
import { decode, libraryOf, LOCK, PYPROJECT, readLock, readPyproject } from '../../bundles/repo.ts';
import { DAGBOARD, packAny, SETTINGS_ID, SNAPSHOT, stored, withDeviceSettings, withLibrary } from '../../bundles/workspace.ts';
import { FUNCTION_INFO } from '../../registry/registry.ts';
import type { ObjectKey, ObjectRecord, Put } from '../driver.ts';
import { prepareRecord, type SaveRequest } from '../object-store.ts';
import { bytesOf, findFile, listFiles, names, present, writeFile, type FolderFile, type FolderHandle } from './handles.ts';
import type { KeptPath, KeptSync } from './device.ts';
import { DAGBOARDS, DATA, fatal, format1Key, FORMAT_1, keptByFormat1, keyOfPart, newer, type SyncOptions, type SyncReport } from './sync/state.ts';
import { SyncWriter } from './sync/apply.ts';
import { format4Refusal, keepsFormat4 } from './format.ts';

export type { ForkRefs, ForkRefUpdate, RepoServices, SyncOptions, SyncReport } from './sync/state.ts';
export { undoSync } from './sync/undo.ts';

/** Syncs the folder with the working copy. Rejects when the folder keeps a workspace of a newer format. */
export function syncFolder(options: SyncOptions): Promise<SyncReport> {
  return new Sync(options).run();
}

/**
 * Whether the folder can keep the workspace: it's empty, but for a README or a licence, as a new
 * repo is, or it keeps a workspace already, in the repo layout, whose pyproject.toml names its
 * library, or in format 1's, with a manifest.json.
 */
export async function keepsWorkspace(folder: FolderHandle): Promise<boolean> {
  const found = await names(folder);
  if (found.includes(MANIFEST) || found.every((name) => /^(readme|licen[cs]e|copying|notice)([.-].*)?$/i.test(name))) {
    return true;
  }
  const pyproject = found.includes(PYPROJECT) ? await findFile(folder, PYPROJECT) : undefined;
  try {
    return pyproject !== undefined && readPyproject(decode(PYPROJECT, await bytesOf(pyproject.handle))).name !== '';
  } catch {
    return false;
  }
}

/**
 * Throws FAILED_PRECONDITION when the folder keeps a workspace of a newer format than this app
 * reads, in its lock or format 1's manifest, so that a sync would write an older one over it.
 */
export async function checkFormat(folder: FolderHandle): Promise<void> {
  for (const [path, read] of [[LOCK, readLock], [MANIFEST, manifestSearchMetadata]] as const) {
    const file = await findFile(folder, path);
    if (file !== undefined) {
      try {
        read(await bytesOf(file.handle));
      } catch (err) {
        newer(folder, err);
      }
    }
  }
}

class Sync extends SyncWriter {
  // What the user agreed the sync deletes and replaces, and the paths it kept copies of for its undo
  private kept?: { review: SyncReview; paths: string[] };
  // Whether this sync upgraded a folder in format 1's layout, which the user agreed to, so a first
  // sync asks nothing more
  private upgraded = false;

  async run(): Promise<SyncReport> {
    const { folder, device } = this.o;
    await present(folder);
    // A lock of format 4 alone, which readFolder() reads, is refused there as a newer format's
    this.format4 = await keepsFormat4(folder, { lock: false });
    if (this.format4 && this.o.readOnly !== true) {
      throw format4Refusal(folder);
    }
    this.base = new Map((await device.files()).map((file) => [file.path, file]));
    this.base.forEach((file, path) => this.recorded.set(path, file));
    if ((await findFile(folder, MANIFEST)) !== undefined) {
      if (!this.o.upgrade) {
        await device.update({ upgrade: 'ask' });
        return { ...this.report, upgrade: true };
      }
      if (!(await this.upgrade())) {
        return this.report;
      }
      this.upgraded = true;
    }
    await this.chooseLibrary();
    await this.readFolder();
    await this.readWorkingCopy();
    await this.movePackages();
    if (this.base.size > 0 && (this.locals.size === 0 || (this.pyproject === undefined && !this.format4))) {
      // An empty working copy never empties the folder, which is the copy outside the browser, and
      // a folder without its pyproject.toml, emptied or replaced, never empties the working copy:
      // the sync merges them, as a first sync would
      await this.record([], [...this.base.keys()]);
      this.base.clear();
    }
    await this.leaveHelpers();
    this.decide();
    if (!(await this.agreed())) {
      return this.report;
    }
    await this.moveDeferred();
    await this.copyConflicts();
    if (this.report.conflicts.length > 0) {
      await this.o.copied?.();
    }
    this.keepResults();
    await this.bringIn();
    await this.removeFromFolder();
    await this.chooseLibraries();
    await this.writeToFolder();
    await this.recordInStep();
    if (!this.report.deferred) {
      await this.forgetPackages();
      await (this.format4 ? this.readDerived() : this.writeDerived());
    }
    await device.update({
      lastSync: this.o.now().toISOString(), conflicts: this.conflictCopies + this.report.conflicts.length, skipped: this.report.skipped.length,
      missing: false, review: undefined, ...(!this.report.deferred && { upgrade: undefined }), ...(this.kept !== undefined && { undo: this.undoOf(this.kept) }),
    });
    return this.report;
  }

  // What a confirmed sync deleted and replaced in the working copy, of what it kept copies of, with
  // what it left at each path, which its undo checks is still there: undefined when it did none of
  // it, as when another tab's commit deferred it
  private undoOf({ review, paths }: { review: SyncReview; paths: string[] }): KeptSync | undefined {
    const kept: KeptPath[] = [];
    for (const path of paths) {
      const outcome = this.plan.get(path);
      const local = this.locals.get(path)!.part();
      const ref = local.kind === 'widget' && local.ref !== undefined ? { ref: local.ref } : {};
      if (outcome === 'removeLocal' || outcome === 'removeBoth') {
        kept.push({ path, ...ref });
      } else if (outcome === 'pull') {
        const part = this.remotes.get(path)?.part;
        const key = part && keyOfPart(part);
        const recorded = this.recorded.get(path);
        const hash = key === undefined ? recorded?.hash : recorded?.object;
        if (part !== undefined && hash !== undefined) {
          kept.push({ path, left: { ...(key !== undefined && { key }), hash }, ...ref });
        }
      }
    }
    if (kept.length === 0) {
      return undefined;
    }
    const done = (changes: SyncChange[]) => changes.filter((change) => kept.some(({ path }) => path === change.path));
    return { stamp: this.stamp, at: this.o.now().toISOString(), library: this.library, deleted: done(review.deleted), replaced: done(review.replaced), paths: kept };
  }

  // Whether the plan goes on: it asks nothing of the user, or they agreed to all it deletes and
  // replaces, which is copied to conflicts/<time>/ first, or chose to keep the working copy's side
  // of all of it, which the plan then writes to the folder, as a first sync would. Otherwise the
  // sync stops before it writes anything, with what it would do as the review, which the device
  // keeps for the status. The first sync with a folder asks too, with what it adds to each side,
  // which the user agrees to as a whole: it copies nothing first, since it deletes nothing, and
  // keeps no undo. Where the folder keeps another workspace, it asks which of the two to keep.
  private async agreed(): Promise<boolean> {
    const review = !this.o.review ? undefined : this.o.first && !this.upgraded ? this.firstReviewOf() : this.reviewOf();
    if (review === undefined) {
      return true;
    }
    const { confirmed, keep } = this.o;
    const within = (changes: SyncChange[], agreed: SyncChange[] = []) => changes.every(({ path }) => agreed.some((change) => change.path === path));
    const covered = (agreed: SyncReview) => agreed.first?.another === review.first?.another
      && within(review.deleted, agreed.deleted) && within(review.replaced, agreed.replaced)
      && within(review.first?.toFolder ?? [], agreed.first?.toFolder) && within(review.first?.toBrowser ?? [], agreed.first?.toBrowser);
    if (review.first?.another === true && (keep !== undefined && covered(keep) || confirmed !== undefined && covered(confirmed))) {
      // The folder keeps another workspace, and the user kept one of the two: the working copy's
      // writes over the folder's, whose files conflicts/<time>/ keeps, or the folder's replaces the
      // working copy's, which is copied there first, as a confirmed sync's are, so its undo can
      // bring it back
      this.keepWorkspace(keep !== undefined ? 'local' : 'folder');
      if (keep === undefined) {
        const going = this.goingOf();
        this.kept = { review: going, paths: await this.keepCopies(going) };
      }
      return true;
    }
    if (review.first !== undefined && review.first.another === undefined && confirmed !== undefined && covered(confirmed)) {
      return true;
    }
    if (review.first === undefined && keep !== undefined && covered(keep)) {
      [...review.deleted, ...review.replaced].forEach(({ path }) => this.keeping.add(path));
      this.decide();
      return true;
    }
    if (review.first === undefined && confirmed !== undefined && covered(confirmed)) {
      this.kept = { review, paths: await this.keepCopies(review) };
      return true;
    }
    await this.o.device.update({ review });
    this.report.review = review;
    return false;
  }

  // ** Format 1 ** //

  // Format 1's files: what the folder changed since this device's last sync is brought in, where the
  // working copy didn't change it too, every file is copied to conflicts/<time>/ and then removed,
  // the manifest last, and the last sync's states are forgotten, but for the data files', which
  // both formats keep in data/. False when another tab's commit deferred it: nothing is removed.
  private async upgrade(): Promise<boolean> {
    const { folder } = this.o;
    const manifest = await findFile(folder, MANIFEST);
    const lists = await Promise.all([listFiles(folder, 'dagboards'), ...FORMAT_1.map((name) => listFiles(folder, name))]);
    const files: { file: FolderFile; bytes: Uint8Array; part?: BundlePart }[] = [];
    for (const file of [...lists.flat().filter(({ path }) => !path.startsWith(DAGBOARDS) || keptByFormat1(path)), ...(manifest ? [manifest] : [])]) {
      const bytes = await this.bytes(file);
      if (bytes === undefined) {
        continue;
      }
      let part: BundlePart | undefined;
      try {
        part = file === manifest ? undefined : readPart(file.path, bytes);
      } catch {
        // Copied as it is
      }
      files.push({ file, bytes, part });
    }
    for (const { file, bytes } of files) {
      const copy = `conflicts/${this.stamp}/${file.path}`;
      this.check();
      await writeFile(folder, copy, bytes);
      this.report.conflicts.push(copy);
    }
    let metadata = new Map<string, BundleSearchMetadata | null>();
    try {
      metadata = manifest === undefined ? metadata : manifestSearchMetadata(files.find(({ file }) => file === manifest)?.bytes ?? new Uint8Array());
    } catch (err) {
      newer(folder, err);
    }
    if (!(await this.bringInFormat1(files.flatMap(({ file, part }) => (part === undefined ? [] : [{ path: file.path, part }])), metadata))) {
      return false;
    }
    for (const { file } of [...files.filter(({ file }) => file !== manifest), ...files.filter(({ file }) => file === manifest)]) {
      this.check();
      try {
        await file.parent.removeEntry(file.handle.name);
      } catch (err) {
        fatal(err);
        this.skip(file.path);
        continue;
      }
      this.report.removed.push(file.path);
    }
    for (const name of FORMAT_1) {
      await this.removeEmpty(name);
    }
    const forget = [...this.base.keys()].filter((path) => !path.startsWith(DATA));
    await this.record([], forget);
    forget.forEach((path) => this.base.delete(path));
    return true;
  }

  // Format 1's parts that the folder changed since the last sync, and the working copy didn't,
  // in one commit, as bringIn does
  private async bringInFormat1(parts: { path: string; part: BundlePart }[], metadata: Map<string, BundleSearchMetadata | null>): Promise<boolean> {
    const puts: Put[] = [];
    const read: { key: ObjectKey; hash?: string }[] = [];
    for (const { path, part } of parts) {
      const key = format1Key(part);
      // A data file has no key, and isn't brought in here
      if (key === undefined || part.kind === 'data') {
        continue;
      }
      const local = await this.o.workingCopy.get(key.type, key.id);
      const base = this.base.get(path);
      const changed = (await sha256(partFile(part).bytes)) !== base?.hash;
      const changedHere = local === undefined ? base?.object !== undefined : local.metadata.hash !== base?.object;
      if (!changed || changedHere) {
        continue;
      }
      const save = this.format1Save(part, key, local, metadata);
      puts.push({ record: await prepareRecord(save, { registry: this.o.registry, author: this.o.author, now: this.o.now() }), ifAbsent: local === undefined });
      read.push({ key, hash: local?.metadata.hash });
      this.report.imported.push(path);
    }
    if (puts.length === 0) {
      return true;
    }
    this.check();
    const result = await this.o.commit(async () => {
      for (const { key, hash } of read) {
        if ((await this.o.workingCopy.get(key.type, key.id))?.metadata.hash !== hash) {
          return undefined;
        }
      }
      return { puts, deletes: [] };
    });
    if (result === undefined || !result.ok) {
      this.report.deferred = true;
      this.report.imported = [];
      return false;
    }
    result.saved.forEach((key) => this.o.heard({ event: 'update', ...key }));
    return true;
  }

  // The save that brings a part of format 1 into the working copy at `key`, over `local`, the working
  // copy's object there, if any. A dagboard takes the search metadata the manifest gives it, or else
  // keeps the working copy's, and the user's settings keep the working copy's device settings and
  // the library they name.
  private format1Save(part: Exclude<BundlePart, { kind: 'data' }>, key: ObjectKey, local: ObjectRecord | undefined, metadata: Map<string, BundleSearchMetadata | null>): SaveRequest {
    switch (part.kind) {
      case 'dagboard':
        return {
          type: DAGBOARD, id: part.id, object: packAny(DagboardSchema, DAGBOARD, part.dagboard),
          searchMetadata: (metadata.has(part.id) ? metadata.get(part.id) : local?.metadata.searchMetadata ?? null) as SaveRequest['searchMetadata'],
        };
      case 'snapshot':
        return { type: SNAPSHOT, id: part.id, object: packAny(DagResultsSchema, SNAPSHOT, part.snapshot) };
      case 'function':
        return { type: FUNCTION_INFO, id: key.id, object: packAny(FunctionInfoSchema, FUNCTION_INFO, part.info) };
      case 'user': {
        const own = local === undefined ? undefined : stored(UserSettingsSchema, USER_SETTINGS, local.object);
        return { type: USER_SETTINGS, id: part.id, object: packAny(UserSettingsSchema, USER_SETTINGS, withLibrary(withDeviceSettings(part.userSettings, own), libraryOf(own, this.appLibraries))) };
      }
      case 'appearance':
        return { type: APPEARANCE, id: SETTINGS_ID, object: packAny(AppearanceSchema, APPEARANCE, part.appearance) };
    }
  }
}
