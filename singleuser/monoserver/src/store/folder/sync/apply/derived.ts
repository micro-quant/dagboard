// A folder's sync, the files it derives from the rest (apply.ts, sync.ts): each written only when
// it changes, and each recorded on the device as the folder has it then, so the next sync finds
// it in step. The sync's last step, `writeDerived`, writes them in its order with these.

import { packedPin, type PackedCommit, type PinnedCommit } from '@microquant/contracts/repo-layout';
import { sha256 } from '../../../../bundles/files.ts';
import {
  FORKS_PACK, INIT, LOCK, metadataBrick, metadataFile, metadataPath, PINNED_PACK, PYPROJECT, pyprojectText, README, readLock, readmeText, withLibraryName, type ReadmeContents,
} from '../../../../bundles/repo.ts';
import { sameBytes } from '../../../../bytes.ts';
import { findFile, listFiles, writeFile } from '../../handles.ts';
import { SyncPlanner } from '../plan.ts';
import { fatal, foldersOf, librariesText, METADATA } from '../state.ts';
import type { HeldBrick } from './lock.ts';
import { deepestFirst } from './outgoing.ts';
import { unchangedSince } from './recorded.ts';

export abstract class SyncDeriver extends SyncPlanner {
  // The pack the folder's lock's trees came from, when the workspace refused a commit it carried
  private refusedPack: string | undefined;

  // The git libraries' commits the folder's lock pins, which the workspace keeps where it doesn't
  // keep them yet, each with a pin the user trusts: the user's own commits, with their trees, from
  // the folder's pack, each object checked against its SHA-1, and a repo's commit by its pin
  // alone, which a dagboard that opens it fetches from its repo. A folder an earlier release kept
  // carries every commit, the repos' too, in PINNED_PACK, which this reads, once, before FORKS_PACK,
  // as that release wrote it last, and writePinned removes. A commit refused is skipped, and the pack
  // the sync writes then leaves it out.
  protected async keepPinned(): Promise<void> {
    const { pinned } = this.o.repo;
    let commits: PinnedCommit[] = [];
    try {
      commits = (this.lock && readLock(this.lock).commits) ?? [];
    } catch {
      // readFolder skipped the lock
    }
    if (pinned === undefined || commits.length === 0) {
      return;
    }
    let read: string | undefined;
    const refused = await pinned.keep(commits, async () => {
      for (const path of [PINNED_PACK, FORKS_PACK]) {
        const file = await findFile(this.o.folder, path);
        const pack = file && (await this.bytes(file));
        if (pack !== undefined) {
          read = path;
          return { pack, path };
        }
      }
      return undefined;
    });
    this.refusedPack = refused.size > 0 ? (read ?? FORKS_PACK) : undefined;
  }

  // The pack of the git objects the workspace keeps of the user's own commits that the lock pins,
  // back to the repo's commit each starts on, and only those, written when it changes and removed
  // once it carries none, as the workspace's pins are dropped. The repos' commits stay out of the
  // folder: their pins in the lock have no tree, and each browser fetches them from their repos.
  // An earlier release's PINNED_PACK, which keepPinned read, goes. The device records the pack's
  // state, so a folder in a drive isn't read again while it's unchanged.
  protected async writePinned(commits: readonly PinnedCommit[]): Promise<PinnedCommit[]> {
    const { pinned } = this.o.repo;
    if (pinned === undefined) {
      return [...commits];
    }
    await this.removePack(PINNED_PACK);
    const forks = commits.filter(({ local }) => local === true).map(({ commit }) => commit);
    const { pack, packed } = forks.length === 0 ? { pack: undefined, packed: new Map<string, PackedCommit>() } : await pinned.pack(forks);
    const file = await findFile(this.o.folder, FORKS_PACK);
    const blob = file && (await this.stat(file));
    const last = this.base.get(FORKS_PACK);
    if (packed.size > 0 && pack !== undefined) {
      const hash = await sha256(pack);
      const found = blob === undefined ? undefined
        : unchangedSince(last, blob) ? last.hash : await sha256(new Uint8Array(await blob.arrayBuffer()));
      if (found !== hash) {
        await this.derive(FORKS_PACK, pack);
      }
      const written = this.report.written.includes(FORKS_PACK) ? await findFile(this.o.folder, FORKS_PACK) : file;
      const now = written && (await this.stat(written));
      if (now !== undefined && (found === hash || this.report.written.includes(FORKS_PACK)) && !(last?.hash === hash && unchangedSince(last, now))) {
        await this.record([this.state(FORKS_PACK, hash, now)]);
      }
    } else {
      await this.removePack(FORKS_PACK);
    }
    if (this.refusedPack !== undefined) {
      this.skip(this.refusedPack);
    }
    return commits.map((pin) => packedPin(pin, packed));
  }

  // Removes a pack from the folder, and the folder `.dagboard/git/` once it's empty, and forgets its state
  private async removePack(path: string): Promise<void> {
    const file = await findFile(this.o.folder, path);
    if (file !== undefined && (await this.stat(file)) !== undefined) {
      this.check();
      try {
        await file.parent.removeEntry(file.handle.name);
        this.report.removed.push(file.path);
      } catch (err) {
        fatal(err);
        this.skip(file.path);
      }
      await this.removeEmpty(path.slice(0, path.lastIndexOf('/')));
    }
    if (this.base.get(path) !== undefined) {
      await this.record([], [path]);
    }
  }

  // The libraries the folder's lock gives commits now, which the next sync compares the folder's with
  protected async recordLibraries(commits: readonly PinnedCommit[]): Promise<void> {
    const file = await findFile(this.o.folder, LOCK);
    const blob = file && !this.report.skipped.includes(LOCK) ? await this.stat(file) : undefined;
    const meta = librariesText(blob === undefined ? this.folderPins : commits);
    const last = this.base.get(LOCK);
    if (blob !== undefined && !(last?.meta === meta && unchangedSince(last, blob))) {
      await this.record([{ ...this.state(LOCK, await sha256(new Uint8Array(await blob.arrayBuffer())), blob), meta }]);
    }
  }

  // pyproject.toml, which names the library the sync keeps, and is the user's otherwise, and its
  // state with the library's name as both sides have it now, which the next sync compares theirs with
  protected async writePyproject(): Promise<void> {
    const pyproject = this.pyproject;
    if (pyproject === undefined || (pyproject.text !== undefined && pyproject.library !== this.library)) {
      await this.derive(PYPROJECT, new TextEncoder().encode(pyproject?.text === undefined ? pyprojectText(this.library) : withLibraryName(pyproject.text, this.library)));
    }
    const written = await findFile(this.o.folder, PYPROJECT);
    const blob = written && (await this.stat(written));
    const last = this.base.get(PYPROJECT);
    if (blob !== undefined && !this.report.skipped.includes(PYPROJECT) && !(last?.meta === this.library && unchangedSince(last, blob))) {
      await this.record([{ ...this.state(PYPROJECT, await sha256(new Uint8Array(await blob.arrayBuffer())), blob), meta: this.library }]);
    }
  }

  // The README, the sync's own while it's the file the sync last wrote, whose state the
  // device keeps, or the one it would write: it writes it in a folder that has none at its first
  // sync, and keeps it in step with the library and the repo the folder is pushed to. A folder's
  // own README, and one the user changed or removed, is theirs.
  protected async writeReadme(contents: ReadmeContents): Promise<void> {
    const { folder } = this.o;
    const bytes = new TextEncoder().encode(readmeText(contents));
    const hash = await sha256(bytes);
    const file = await findFile(folder, README);
    const blob = file && (await this.stat(file));
    const last = this.base.get(README);
    if (file === undefined ? this.base.has(PYPROJECT) : blob === undefined) {
      return;
    }
    if (blob !== undefined) {
      const found = unchangedSince(last, blob) ? last.hash : await sha256(new Uint8Array(await blob.arrayBuffer()));
      if (found === hash) {
        // In step: the sync's from now on
        if (!(last?.hash === hash && unchangedSince(last, blob))) {
          await this.record([this.state(README, hash, blob)]);
        }
        return;
      }
      if (found !== last?.hash) {
        return;
      }
    }
    await this.derive(README, bytes);
    const written = this.report.written.includes(README) ? await findFile(folder, README) : undefined;
    const now = written && (await this.stat(written));
    if (now !== undefined) {
      await this.record([this.state(README, hash, now)]);
    }
  }

  // The package's folders that no brick is in anymore: each empty __init__.py that `inits`, the
  // ones the sync writes, no longer lists goes, with its folder, where it's the folder's only file.
  // A folder that keeps other files, such as helper modules, keeps it, and so does one the user
  // wrote code in. Deepest first, so a folder that held only such folders goes too.
  protected async removeEmptyPackages(inits: ReadonlySet<string>): Promise<void> {
    const files = await listFiles(this.o.folder, this.library, true);
    const gone = new Set<string>();
    const packages = files.filter(({ path }) => path.endsWith(`/${INIT}`)).map(({ path }) => path.slice(0, -INIT.length - 1));
    for (const folder of deepestFirst(packages.filter((folder) => folder !== this.library))) {
      const init = `${folder}/${INIT}`;
      const inside = files.filter(({ path }) => path.startsWith(`${folder}/`) && !gone.has(path));
      if (inits.has(init) || inside.length !== 1 || inside[0]!.path !== init || (await this.stat(inside[0]!))?.size !== 0) {
        continue;
      }
      this.check();
      try {
        await inside[0]!.parent.removeEntry(INIT);
      } catch (err) {
        fatal(err);
        this.skip(init);
        continue;
      }
      gone.add(init);
      this.report.removed.push(init);
      await this.removeEmpty(folder);
    }
  }

  // Each brick's metadata, as the working copy has it, and none for a brick that's gone, nor the
  // folders that held only theirs
  protected async writeMetadata(bricks: readonly HeldBrick[]): Promise<void> {
    const kept = new Set(bricks.map(({ name }) => name));
    const emptied = new Set<string>();
    for (const file of await listFiles(this.o.folder, METADATA, true)) {
      const name = metadataBrick(file.path);
      if (name !== undefined && !kept.has(name)) {
        this.check();
        try {
          await file.parent.removeEntry(file.handle.name);
        } catch (err) {
          fatal(err);
          this.skip(file.path);
          continue;
        }
        this.report.removed.push(file.path);
        foldersOf(file.path).filter((folder) => folder.length > METADATA.length).forEach((folder) => emptied.add(folder));
      }
    }
    for (const folder of deepestFirst(emptied)) {
      await this.removeEmpty(folder);
    }
    for (const { name, code, metadata } of bricks) {
      if (metadata !== undefined) {
        const cached = await findFile(this.o.folder, metadataPath(name));
        await this.derive(metadataPath(name), await metadataFile(code, metadata), cached && (await this.bytes(cached)));
      }
    }
  }

  // Writes a derived file, unless it has these bytes already
  protected async derive(path: string, bytes: Uint8Array, found?: Uint8Array): Promise<void> {
    if (found !== undefined && sameBytes(bytes, found)) {
      return;
    }
    this.check();
    try {
      await writeFile(this.o.folder, path, bytes);
    } catch (err) {
      fatal(err);
      this.skip(path);
      return;
    }
    this.report.written.push(path);
    // The sync's own file, which it has written again
    this.report.skipped = this.report.skipped.filter((skipped) => skipped !== path);
  }
}
