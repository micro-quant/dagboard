// A folder's sync, the files it derives from the rest (apply.ts, sync.ts): each written only when
// it changes, and each recorded on the device as the folder has it then, so the next sync finds
// it in step. The sync's last step, `writeDerived`, writes them in its order with these.

import { packedPin, type PackedCommit, type PinnedCommit } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { sha256 } from '../../../../bundles/files.ts';
import {
  FORKS_PACK, INIT, LOCK, metadataBrick, metadataFile, metadataPath, PINNED_PACK, PYPROJECT, pyprojectText, README, readLock, readmeText, withLibraryName, type ReadmeContents,
} from '../../../../bundles/repo.ts';
import { sameBytes } from '../../../../bytes.ts';
import { forkCopy, forkObjects, isForkName } from '../../../../sources/git-fork-refs.ts';
import { objectSha, readPack, writePack, type PackObject } from '../../../../sources/git-pack.ts';
import { findFile, listFiles, writeFile } from '../../handles.ts';
import { SyncPlanner } from '../plan.ts';
import { fatal, foldersOf, librariesText, METADATA, type ForkRefUpdate } from '../state.ts';
import type { HeldBrick } from './lock.ts';
import { deepestFirst } from './outgoing.ts';
import { unchangedSince } from './recorded.ts';

export abstract class SyncDeriver extends SyncPlanner {
  // The pack the folder's lock's trees came from, when the workspace refused a commit it carried
  private refusedPack: string | undefined;
  // The commits the workspace refused of those the folder's lock pins
  private refused = new Set<string>();

  // The git libraries' commits the folder's lock pins, which the workspace keeps where it doesn't
  // keep them yet, each with a pin the user trusts: the user's own commits, with their trees, from
  // the forks' refs of the git that keeps the folder, where it has them, and the folder's pack, each
  // object checked against its SHA-1, and a repo's commit by its pin alone, which a dagboard that
  // opens it fetches from its repo. A folder an earlier release kept carries every commit, the
  // repos' too, in PINNED_PACK, which this reads, once, before FORKS_PACK, as that release wrote it
  // last, and writePinned removes. A commit refused is skipped, and the pack the sync writes then
  // leaves it out.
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
      let pack: { pack: Uint8Array; path: string } | undefined;
      for (const path of [PINNED_PACK, FORKS_PACK]) {
        const file = await findFile(this.o.folder, path);
        const bytes = file && (await this.bytes(file));
        if (bytes !== undefined) {
          pack = { pack: bytes, path };
          break;
        }
      }
      const refs = await this.readForkRefs(commits);
      if (refs === undefined) {
        read = pack?.path;
        return pack;
      }
      // What the refs carry, with what the folder's pack carries of the forks an earlier release wrote there
      const objects = new Map(refs.objects);
      try {
        for (const object of pack === undefined ? [] : await readPack(pack.pack, pack.path)) {
          objects.set(await objectSha(object), object);
        }
      } catch {
        // A pack that isn't one carries nothing
      }
      read = pack?.path ?? refs.where;
      return { pack: await writePack([...objects.values()]), path: read };
    });
    this.refusedPack = refused.size > 0 ? (read ?? FORKS_PACK) : undefined;
    this.refused = new Set(refused.keys());
  }

  // The objects of the forks the lock pins, from their refs, where the git that keeps the folder
  // has any, rebuilt as a bundle's pack carries them: undefined where it has none of them. A ref
  // whose copy isn't one the app writes is left out, so its fork is refused.
  private async readForkRefs(commits: readonly PinnedCommit[]): Promise<{ objects: Map<string, PackObject>; where: string } | undefined> {
    const { forks } = this.o;
    if (forks === undefined) {
      return undefined;
    }
    let refs: Map<string, string>;
    let tips: string[];
    let fetched: Map<string, PackObject>;
    try {
      refs = await forks.list();
      tips = [...new Set(commits.flatMap(({ local, branch }) => (local === true && branch !== undefined && refs.has(branch) ? [branch] : [])))];
      if (tips.length === 0) {
        return undefined;
      }
      fetched = await forks.read(tips.map((name) => refs.get(name)!));
    } catch (err) {
      // Refs the git can't give leave the forks to the folder's pack
      fatal(err);
      return undefined;
    }
    const objects = new Map<string, PackObject>();
    for (const name of tips) {
      try {
        (await forkObjects(fetched, refs.get(name)!, `${forks.prefix}${name}`)).forEach((object, sha) => objects.set(sha, object));
      } catch (err) {
        if (!(err instanceof RpcError) || err.code !== Code.INVALID_ARGUMENT) {
          throw err;
        }
      }
    }
    return { objects, where: `${forks.prefix}${tips[0]}` };
  }

  // The git objects the workspace keeps of the user's own commits that the lock pins, back to the
  // repo's commit each starts on, and only those: as the forks' refs of the git that keeps the
  // folder, where it can keep them, and else in the folder's pack, written when it changes and
  // removed once it carries none, as the workspace's pins are dropped, or the refs carry them all.
  // The repos' commits stay out of the folder: their pins in the lock have no tree, and each browser
  // fetches them from their repos. An earlier release's PINNED_PACK, which keepPinned read, goes.
  // The device records the pack's state, so a folder in a drive isn't read again while it's unchanged.
  protected async writePinned(commits: readonly PinnedCommit[]): Promise<PinnedCommit[]> {
    const { pinned } = this.o.repo;
    if (pinned === undefined) {
      return [...commits];
    }
    await this.removePack(PINNED_PACK);
    const forks = commits.filter(({ local }) => local === true).map(({ commit }) => commit);
    const all = forks.length === 0 ? { pack: undefined, packed: new Map<string, PackedCommit>() } : await pinned.pack(forks);
    const left = this.o.forks === undefined ? forks : await this.writeForkRefs(commits, all.pack, all.packed);
    const { pack } = left.length === forks.length ? all : left.length === 0 ? { pack: undefined } : await pinned.pack(left);
    const packed = new Map([...all.packed].filter(([commit]) => left.includes(commit)));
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
    return commits.map((pin) => packedPin(pin, all.packed));
  }

  // Moves the forks' refs to the copies of the forks the lock pins, and removes those of the forks
  // it no longer pins, while each ref is still where the sync read it: answers the forks it
  // couldn't write so, which the folder's pack carries instead, as it does all of them where the
  // git refuses the refs. ABORTED where a ref moved meanwhile, so the next sync starts again.
  private async writeForkRefs(commits: readonly PinnedCommit[], pack: Uint8Array | undefined, packed: ReadonlyMap<string, PackedCommit>): Promise<string[]> {
    const forks = this.o.forks!;
    const local = commits.filter(({ local: own }) => own === true);
    const objects = new Map<string, PackObject>();
    for (const object of pack === undefined ? [] : await readPack(pack, FORKS_PACK)) {
      objects.set(await objectSha(object), object);
    }
    const copies = new Map<string, { tip: string; objects: Map<string, PackObject> }>();
    const left: string[] = [];
    for (const { repo, commit } of local) {
      const { branch, base } = packed.get(commit) ?? {};
      if (branch === undefined || base === undefined || !isForkName(branch) || copies.has(branch)) {
        left.push(commit);
        continue;
      }
      try {
        copies.set(branch, await forkCopy(objects, { repo, commit, base }));
      } catch (err) {
        if (!(err instanceof RpcError) || err.code !== Code.INVALID_ARGUMENT) {
          throw err;
        }
        left.push(commit);
      }
    }
    // Neither lock pins a fork, so there's no ref to move or remove, and the git isn't asked: a
    // host's API lists the refs with a request of its own
    if (local.length === 0 && !this.folderPins.some(({ local: own }) => own === true)) {
      return left;
    }
    try {
      const refs = await forks.list();
      const updates: ForkRefUpdate[] = [];
      const moved = new Map<string, PackObject>();
      for (const [name, { tip, objects: reached }] of copies) {
        const from = refs.get(name);
        if (from !== tip) {
          updates.push({ name, ...(from !== undefined && { from }), to: tip });
          reached.forEach((object, sha) => moved.set(sha, object));
        }
      }
      // A fork this browser couldn't keep, or can't copy, keeps its ref, for a browser that keeps it
      const kept = new Set([
        ...left.map((commit) => packed.get(commit)?.branch),
        ...this.folderPins.filter(({ commit }) => this.refused.has(commit) || left.includes(commit)).map(({ branch }) => branch),
      ]);
      for (const [name, from] of refs) {
        if (!copies.has(name) && !kept.has(name)) {
          updates.push({ name, from });
        }
      }
      if (updates.length > 0) {
        this.check();
        // An empty repo on a host takes refs once its branch has a commit: the README the sync writes
        await forks.startBranch?.(new TextEncoder().encode(readmeText({ library: this.library, repo: this.repo })));
        await forks.write(updates, [...moved.values()]);
      }
    } catch (err) {
      fatal(err);
      if (err instanceof RpcError && err.code === Code.ABORTED) {
        throw err;
      }
      return local.map(({ commit }) => commit);
    }
    return left;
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
  // own README, and one the user changed or removed, is theirs. One that an earlier release wrote
  // in a drive's folder, `earlier`, is the sync's too, so it comes in line on every device.
  protected async writeReadme(contents: ReadmeContents, earlier: readonly string[] = []): Promise<void> {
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
      if (found !== last?.hash && !(await Promise.all(earlier.map((text) => sha256(new TextEncoder().encode(text))))).includes(found)) {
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
