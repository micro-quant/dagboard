// What git keeps of the folder the workspace is kept in, read from its `.git` folder, for
// Share: the branch it's on, the commit it's at, the remote that branch pushes to, and the commit
// that remote had of it when git last pushed or fetched, and a file's blob at a commit, to tell
// whether the folder's file is the one committed. It only reads, and only what git writes in a
// working tree's `.git` folder: loose and packed refs, loose objects, and packs of version 2 with
// their index, deltas too. A `.git` that's a file, as a linked worktree's or a submodule's is,
// points outside the folder, where the browser can't read, so it reads as no repo.
//
// Its parts are in git/: blobs.ts, the SHA-1 git names a file's bytes by; format.ts, an object's
// type and bytes, and a commit's tree and parents; config.ts, the config's sections and keys;
// delta.ts, a pack's deltas; pack.ts, a pack and its index; objects.ts, GitObjectReader, the
// repo's objects, loose and packed, and a tree's entries; and refs.ts, GitRefReader, which builds
// on it, the branch, its commit, its remote and what the remote has of it. GitRepo, here, builds
// on them both, with what Share and the folder's history ask of a commit: a file's blob, the files
// under a folder or in the whole tree, the tree's id and whether it reaches another commit, and of
// the repo, whether the app keeps its history.

import type { FolderHandle } from './handles.ts';
import { named } from './handles.ts';
import { parseConfig } from './git/config.ts';
import { parentsOf, treeOf } from './git/format.ts';
import { MissingObject } from './git/objects.ts';
import { GitRefReader } from './git/refs.ts';

export { blobId, isBlob } from './git/blobs.ts';

/** The file in `.git` that says the app keeps the repo's history (history.ts). */
export const HISTORY_MARKER = 'dagboard';

/** The repo whose `.git` folder `folder` has, or undefined when it has none. */
export async function openRepo(folder: FolderHandle): Promise<GitRepo | undefined> {
  try {
    return new GitRepo(await folder.getDirectoryHandle('.git'));
  } catch (err) {
    if (named(err, 'NotFoundError') || named(err, 'TypeMismatchError')) {
      return undefined;
    }
    throw err;
  }
}

export class GitRepo extends GitRefReader {
  /** The id of the blob at `path` in the commit's tree, or undefined when the tree has no file there. */
  async blobAt(commit: string, path: string): Promise<string | undefined> {
    let tree = treeOf(await this.object(commit, 'commit'));
    const parts = path.split('/');
    for (const [i, part] of parts.entries()) {
      const entry = (await this.tree(tree)).get(part);
      if (entry === undefined) {
        return undefined;
      }
      const last = i === parts.length - 1;
      if (last) {
        // A folder or a submodule isn't a file
        return entry.mode.startsWith('4') || entry.mode === '160000' ? undefined : entry.id;
      }
      if (!entry.mode.startsWith('4')) {
        return undefined;
      }
      tree = entry.id;
    }
    return undefined;
  }

  /**
   * The files under the folder at `dir` in the commit's tree, by their paths from the repo's root,
   * each with its blob's id: none when the tree has no folder there. Submodules aren't files.
   */
  async filesAt(commit: string, dir: string): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    let tree: string | undefined = treeOf(await this.object(commit, 'commit'));
    for (const part of dir.split('/')) {
      const entry: { mode: string; id: string } | undefined = (await this.tree(tree)).get(part);
      if (entry === undefined || !entry.mode.startsWith('4')) {
        return files;
      }
      tree = entry.id;
    }
    await this.walk(tree, `${dir}/`, files);
    return files;
  }

  /** The SHA-1 of the commit's tree. */
  async treeAt(commit: string): Promise<string> {
    return treeOf(await this.object(commit, 'commit'));
  }

  /** Every file in the commit's tree, by its path from the repo's root, each with its blob's id. Submodules aren't files. */
  async allFiles(commit: string): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    await this.walk(treeOf(await this.object(commit, 'commit')), '', files);
    return files;
  }

  /** Whether the app keeps this repo's history, as its marker or its config's `[dagboard]` section says (history.ts). */
  async keptByApp(): Promise<boolean> {
    return (await this.bytes(HISTORY_MARKER)) !== undefined
      || parseConfig((await this.text('config')) ?? '').get('dagboard')?.get('history') === 'true';
  }

  /**
   * Whether `commit` is `from` or one of its ancestors, among the `limit` commits nearest `from`.
   * A commit the repo lacks, as a shallow clone's parents are, ends that line.
   */
  async reaches(from: string, commit: string, limit = 2000): Promise<boolean> {
    const seen = new Set<string>();
    const queue = [from];
    while (queue.length > 0 && seen.size < limit) {
      const id = queue.shift()!;
      if (id === commit) {
        return true;
      }
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      const found = await this.object(id, 'commit').catch((err: unknown) => {
        if (err instanceof MissingObject) return undefined;
        throw err;
      });
      if (found !== undefined) {
        queue.push(...parentsOf(found));
      }
    }
    return false;
  }

  // Adds the files of the tree `id`, and of its folders, to `files`, each path after `prefix`
  private async walk(id: string, prefix: string, files: Map<string, string>): Promise<void> {
    for (const [name, entry] of await this.tree(id)) {
      if (entry.mode.startsWith('4')) {
        await this.walk(entry.id, `${prefix}${name}/`, files);
      } else if (entry.mode !== '160000') {
        files.set(`${prefix}${name}`, entry.id);
      }
    }
  }
}
