// The repo's objects, read from its `.git` folder: loose ones, inflated, and those in its packs
// (pack.ts), with a tag followed to the object it tags, and a tree's entries. GitObjectReader is
// the class the repo's refs (refs.ts) and the repo itself (git.ts) build on, which keeps the
// `.git` folder's handle and the packs, read once, and reads its files.

import { unzlibSync } from 'fflate';
import { hex } from '../../../bytes.ts';
import type { FolderHandle } from '../handles.ts';
import { bytesOf, findFile, named } from '../handles.ts';
import type { GitObject } from './format.ts';
import { Pack } from './pack.ts';

export abstract class GitObjectReader {
  protected readonly dir: FolderHandle;
  private packs?: Promise<{ name: string; pack: Pack }[]>;

  constructor(dir: FolderHandle) {
    this.dir = dir;
  }

  // A tree's entries, by name
  protected async tree(id: string): Promise<Map<string, { mode: string; id: string }>> {
    const { bytes } = await this.object(id, 'tree');
    const entries = new Map<string, { mode: string; id: string }>();
    const decoder = new TextDecoder();
    let at = 0;
    while (at < bytes.length) {
      const space = bytes.indexOf(0x20, at);
      const nul = bytes.indexOf(0, space);
      if (space < 0 || nul < 0 || nul + 21 > bytes.length) {
        throw new Error(`the tree ${id} can't be read`);
      }
      const mode = decoder.decode(bytes.subarray(at, space));
      const name = decoder.decode(bytes.subarray(space + 1, nul));
      entries.set(name, { mode, id: hex(bytes.subarray(nul + 1, nul + 21)) });
      at = nul + 21;
    }
    return entries;
  }

  // An object, loose or packed, which must be of `type`, following a tag to the object it tags
  protected async object(id: string, type: GitObject['type']): Promise<GitObject> {
    let object = await this.read(id);
    for (let depth = 0; object.type === 'tag' && type !== 'tag' && depth < 5; depth++) {
      const target = /^object ([0-9a-f]{40})$/m.exec(new TextDecoder().decode(object.bytes))?.[1];
      if (target === undefined) break;
      object = await this.read(target);
    }
    if (object.type !== type) {
      throw new Error(`${id} is a ${object.type}, not a ${type}`);
    }
    return object;
  }

  /** An object, loose or packed, as git stores it, or undefined where the repo hasn't it. */
  async load(id: string): Promise<GitObject | undefined> {
    try {
      return await this.read(id);
    } catch (err) {
      if (err instanceof MissingObject) {
        return undefined;
      }
      throw err;
    }
  }

  private async read(id: string): Promise<GitObject> {
    const loose = await this.bytes(`objects/${id.slice(0, 2)}/${id.slice(2)}`);
    if (loose !== undefined) {
      const raw = unzlibSync(loose);
      const nul = raw.indexOf(0);
      const [type] = new TextDecoder().decode(raw.subarray(0, nul)).split(' ');
      return { type: type as GitObject['type'], bytes: raw.subarray(nul + 1) };
    }
    for (const { pack } of await this.loadPacks()) {
      const offset = pack.offsetOf(id);
      if (offset !== undefined) {
        return pack.read(offset, (base) => this.read(base));
      }
    }
    throw new MissingObject(id);
  }

  /** The repo's packs, each by its name, `pack-<checksum>`, with the ids of the objects it holds. */
  async packIds(): Promise<{ name: string; ids: string[] }[]> {
    return (await this.loadPacks()).map(({ name, pack }) => ({ name, ids: pack.ids() }));
  }

  private loadPacks(): Promise<{ name: string; pack: Pack }[]> {
    this.packs ??= (async () => {
      const packs: { name: string; pack: Pack }[] = [];
      let dir: FolderHandle;
      try {
        dir = await (await this.dir.getDirectoryHandle('objects')).getDirectoryHandle('pack');
      } catch (err) {
        if (named(err, 'NotFoundError') || named(err, 'TypeMismatchError')) return packs;
        throw err;
      }
      for await (const handle of dir.values()) {
        if (handle.kind !== 'file' || !/^pack-[0-9a-f]+\.idx$/.test(handle.name)) continue;
        const pack = await findFile(dir, handle.name.replace(/\.idx$/, '.pack'));
        if (pack === undefined) continue;
        const index = await bytesOf(handle);
        // A drive's folder gives a file's bytes only as a whole
        const file = await pack.handle.getFile();
        packs.push({ name: handle.name.slice(0, -'.idx'.length), pack: new Pack(index, file instanceof Blob ? file : new Blob([await file.arrayBuffer()])) });
      }
      return packs;
    })();
    return this.packs;
  }

  protected async bytes(path: string): Promise<Uint8Array | undefined> {
    const file = await findFile(this.dir, path);
    return file === undefined ? undefined : await bytesOf(file.handle);
  }

  protected async text(path: string): Promise<string | undefined> {
    const bytes = await this.bytes(path);
    return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
  }
}

/** An object the repo doesn't have. */
export class MissingObject extends Error {
  constructor(id: string) {
    super(`the repo has no object ${id}`);
  }
}
