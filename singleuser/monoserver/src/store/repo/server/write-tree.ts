// The trees a commit builds on the head's: only those the changes reach are new, and each new
// tree and blob goes in the objects the push sends.

import { FILE_MODE, gitOrder, treeBytes, TREE_MODE, type GitTreeEntry } from '../../../sources/git-format.ts';
import { objectSha, type PackObject } from '../../../sources/git-pack.ts';
import type { RepoChanges } from '../api.ts';

// An executable file's mode, which a written file keeps
const EXECUTABLE_MODE = '100755';

/** What a commit builds: the trees and blobs the branch has, by SHA-1, and the objects to push. */
export interface Building {
  trees: Map<string, GitTreeEntry[]>;
  blobs: Map<string, Uint8Array>;
  objects: PackObject[];
}

/**
 * The tree `tree` with `changes`, by their paths in it, or undefined once nothing is left in it.
 * Only the trees the changes reach are new; the others keep their SHA-1s.
 */
export async function writeTree(tree: string | undefined, changes: RepoChanges, building: Building): Promise<string | undefined> {
  const entries = new Map((tree === undefined ? [] : building.trees.get(tree) ?? []).map((entry) => [entry.name, entry]));
  const below = new Map<string, Map<string, Uint8Array | null>>();
  for (const [path, bytes] of changes) {
    const slash = path.indexOf('/');
    if (slash >= 0) {
      const folder = path.slice(0, slash);
      below.set(folder, (below.get(folder) ?? new Map()).set(path.slice(slash + 1), bytes));
    } else if (bytes === null) {
      entries.delete(path);
    } else {
      const object: PackObject = { type: 'blob', bytes };
      const sha = await objectSha(object);
      if (!building.blobs.has(sha)) {
        building.blobs.set(sha, bytes);
        building.objects.push(object);
      }
      // A written file is a regular one, or stays executable: a symbolic link or a submodule at its
      // path is replaced, since the bytes are the file's, not a path to point to
      const mode = entries.get(path)?.mode === EXECUTABLE_MODE ? EXECUTABLE_MODE : FILE_MODE;
      entries.set(path, { mode, name: path, sha });
    }
  }
  for (const [folder, inside] of below) {
    const was = entries.get(folder);
    const sha = await writeTree(was?.mode === TREE_MODE ? was.sha : undefined, inside, building);
    if (sha === undefined) {
      entries.delete(folder);
    } else {
      entries.set(folder, { mode: TREE_MODE, name: folder, sha });
    }
  }
  if (entries.size === 0) {
    return undefined;
  }
  const sorted = [...entries.values()].sort(gitOrder);
  const object: PackObject = { type: 'tree', bytes: treeBytes(sorted) };
  const sha = await objectSha(object);
  if (!building.trees.has(sha)) {
    building.trees.set(sha, sorted);
    building.objects.push(object);
  }
  return sha;
}

/** The empty tree, for a commit that leaves nothing. */
export async function emptyTree(trees: Map<string, GitTreeEntry[]>, objects: PackObject[]): Promise<string> {
  const object: PackObject = { type: 'tree', bytes: new Uint8Array() };
  const sha = await objectSha(object);
  if (!trees.has(sha)) {
    trees.set(sha, []);
    objects.push(object);
  }
  return sha;
}
