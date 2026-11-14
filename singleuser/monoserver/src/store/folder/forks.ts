// The workspace's forks as refs of the folder's own git, where the workspace is kept in a folder on
// the device whose `.git` the app keeps (history.ts). Each fork the lock pins is the ref
//
//   refs/dagboard/forks/<branch HEAD names>/<local branch>
//
// beside the branch, at its copy (sources/git-fork-refs.ts), whose objects are written loose, as
// git writes them, so `git log` and `git fsck` read them as git's own, and a `git push` of the ref
// carries the fork to a git server as the app keeps it there.
//
// The refs are read wherever the `.git` is the app's, and written there too, by a browser that
// doesn't keep the folder's history as well, so the browsers that share the folder keep its forks
// in one place. A browser that keeps the history makes the repo where the folder has none yet. A
// folder without one otherwise, a `.git` of the user's own, which the app leaves alone, a repo git
// holds a lock in, and one whose HEAD names no branch answer FAILED_PRECONDITION, so the sync keeps
// the forks in the folder's pack instead.
//
// A ref is written loose, as git writes one. One that git packed, as `git gc` does, is read from
// packed-refs, and removed from there too. Each ref moves only while it's still where the sync
// read it, and while HEAD names the branch it read: ABORTED otherwise.
//
// A folder in a cloud drive keeps its forks the same way, in a `.git` of packs alone, which
// drive/forks.ts writes in place of the loose objects and refs here (`keep`).

import { Code, RpcError } from '@microquant/contracts/rpc';
import { parseTree, SUBMODULE_MODE, TREE_MODE } from '../../sources/git-format.ts';
import { copiesOwnCommit, FORK_FILE, forkRefs } from '../../sources/git-fork-refs.ts';
import type { PackObject } from '../../sources/git-pack.ts';
import { GitRepo } from './git.ts';
import { parentsOf, treeOf, type GitObject } from './git/format.ts';
import { bytesOf, findFile, named, writeFile, type FolderHandle } from './handles.ts';
import { appRepo, canKeepHistory, gitBusy, HISTORY_BRANCH, makeAppRepo, Objects } from './history.ts';
import type { ForkRefs, ForkRefUpdate } from './sync.ts';

/** The forks of the workspace kept in `folder`, on the device, as refs of its `.git` where the app keeps it, which it makes with `make`. */
export class FolderForks implements ForkRefs {
  private readonly folder: FolderHandle;
  private readonly make: boolean;
  // The branch HEAD names, as the sync's list read it
  private branch: string | undefined;

  constructor(folder: FolderHandle, { make }: { make: boolean }) {
    this.folder = folder;
    this.make = make;
  }

  get prefix(): string {
    return forkRefs(this.branch ?? HISTORY_BRANCH);
  }

  async list(): Promise<Map<string, string>> {
    const repo = await this.repo();
    const refs = repo === undefined ? new Map<string, string>() : await repo.refsUnder(this.prefix);
    return new Map([...refs].filter(([name]) => !name.includes('/')));
  }

  async read(tips: readonly string[]): Promise<Map<string, PackObject>> {
    const repo = await this.repo();
    return repo === undefined ? new Map() : copiesFrom(tips, (id) => repo.load(id));
  }

  async write(updates: readonly ForkRefUpdate[], objects: readonly PackObject[]): Promise<void> {
    const dir = this.make ? await makeAppRepo(this.folder) : await appRepo(this.folder);
    if (dir === undefined) {
      throw this.refused('it has no git repo the app keeps');
    }
    const refs: RefMove[] = updates.map(({ name, from, to }) => ({ ref: `${this.prefix}${name}`, ...(from !== undefined && { from }), ...(to !== undefined && { to }) }));
    if (await gitBusy(dir)) {
      throw this.refused('git is changing its repo');
    }
    const repo = new GitRepo(dir);
    const { branch } = await repo.state();
    if (branch === undefined) {
      throw this.refused("its repo's HEAD names no branch");
    }
    if (forkRefs(branch) !== this.prefix) {
      throw this.moved(`its repo's HEAD moved to the branch ${branch}`);
    }
    for (const { ref, from } of refs) {
      if ((await findFile(dir, `${ref}.lock`)) !== undefined) {
        throw this.refused(`git is changing its ref ${ref}`);
      }
      if ((await repo.resolve(ref)) !== from) {
        throw this.moved(`its ref ${ref} moved`);
      }
    }
    await this.keep(dir, repo, refs, objects);
  }

  /**
   * Keeps `objects` in the repo whose `.git` is `dir`, and moves each ref, once the write checked
   * that it's still where the sync read it: the objects loose, and each ref loose, as git writes them.
   */
  protected async keep(dir: FolderHandle, _repo: GitRepo, refs: readonly RefMove[], objects: readonly PackObject[]): Promise<void> {
    const loose = new Objects(dir);
    for (const { type, bytes } of objects) {
      await loose.write(type, bytes);
    }
    let packed = await packedRefs(dir);
    for (const { ref, to } of refs) {
      if (to !== undefined) {
        // A loose ref, which git reads before a packed one of the same name
        await writeFile(dir, ref, new TextEncoder().encode(`${to}\n`));
        continue;
      }
      await removeLooseRef(dir, ref);
      if (packed?.includes(ref) === true) {
        packed = withoutRef(packed, ref);
        await writeFile(dir, 'packed-refs', new TextEncoder().encode(packed));
      }
    }
  }

  // The app's repo, which names the branch the forks' refs are named by: undefined where the
  // folder has none yet, which the first write makes
  private async repo(): Promise<GitRepo | undefined> {
    const dir = await appRepo(this.folder);
    if (dir === undefined) {
      if (this.make && (await canKeepHistory(this.folder))) {
        this.branch = HISTORY_BRANCH;
        return undefined;
      }
      throw this.refused('it has no git repo the app keeps');
    }
    const repo = new GitRepo(dir);
    const { branch } = await repo.state();
    if (branch === undefined) {
      throw this.refused("its repo's HEAD names no branch");
    }
    this.branch = branch;
    return repo;
  }

  private refused(why: string): RpcError {
    return new RpcError(Code.FAILED_PRECONDITION, `The folder ${this.folder.name} keeps the workspace's forks in its pack, since ${why}`);
  }

  private moved(why: string): RpcError {
    return new RpcError(Code.ABORTED, `The folder ${this.folder.name}'s git changed while the app wrote the workspace's forks, since ${why}: the next sync writes them again`);
  }
}

/** A ref's move, by its whole name: `to` undefined removes it. */
export interface RefMove {
  ref: string;
  from?: string;
  to?: string;
}

/**
 * The objects of the copies that `tips` reach, each by its SHA-1, as `load` gives them: each copy's
 * commit, its tree and what that holds, but submodules, whose commits are other repos', back to
 * the copy of the repo's commit. A commit that isn't a copy ends its line, so the reader refuses
 * its fork, and an object `load` doesn't give is left out.
 */
export async function copiesFrom(tips: Iterable<string>, load: (id: string) => Promise<GitObject | undefined>): Promise<Map<string, PackObject>> {
  const out = new Map<string, PackObject>();
  const kept = async (id: string): Promise<PackObject | undefined> => {
    const object = out.get(id) ?? (await load(id));
    if (object === undefined || object.type === 'tag') {
      return undefined;
    }
    out.set(id, object as PackObject);
    return object as PackObject;
  };
  const walk = async (id: string) => {
    const tree = await kept(id);
    for (const { mode, sha } of tree?.type === 'tree' ? parseTree(tree.bytes, `the tree ${id}`) : []) {
      if (mode === TREE_MODE) {
        await walk(sha);
      } else if (mode !== SUBMODULE_MODE) {
        await kept(sha);
      }
    }
  };
  const seen = new Set<string>();
  for (const tip of tips) {
    for (let at: string | undefined = tip; at !== undefined && !seen.has(at);) {
      seen.add(at);
      const commit = await kept(at);
      if (commit?.type !== 'commit') {
        break;
      }
      const tree = treeOf(commit);
      await walk(tree);
      const top = out.get(tree);
      const own = top?.type === 'tree' ? parseTree(top.bytes, `the tree ${tree}`).find(({ name, mode }) => name === FORK_FILE && mode !== TREE_MODE) : undefined;
      const fork = own === undefined ? undefined : out.get(own.sha);
      if (fork?.type !== 'blob') {
        break;
      }
      at = copiesOwnCommit(fork.bytes) ? parentsOf(commit)[0] : undefined;
    }
  }
  return out;
}

/** The text of the repo's packed-refs, or undefined where it has none. */
export async function packedRefs(dir: FolderHandle): Promise<string | undefined> {
  const file = await findFile(dir, 'packed-refs');
  return file === undefined ? undefined : new TextDecoder().decode(await bytesOf(file.handle));
}

/** Removes the loose ref `ref`, where there's one, and its folders that are empty then. */
export async function removeLooseRef(dir: FolderHandle, ref: string): Promise<void> {
  const file = await findFile(dir, ref);
  if (file !== undefined) {
    await file.parent.removeEntry(file.handle.name);
  }
  await removeEmpty(dir, ref.slice(0, ref.lastIndexOf('/')));
}

/** packed-refs without `ref`, and the line that gives the object a tag of it peels to. */
export function withoutRef(text: string, ref: string): string {
  const lines = text.split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.split(/\s+/)[1] === ref) {
      while (lines[i + 1]?.startsWith('^') === true) {
        i++;
      }
      continue;
    }
    kept.push(lines[i]!);
  }
  return kept.join('\n');
}

// Removes the folder at `path` from `.git`, and each above it up to refs/, while it's empty, as git does once it deletes a ref
async function removeEmpty(dir: FolderHandle, path: string): Promise<void> {
  const parts = path.split('/');
  while (parts.length > 1) {
    const name = parts.pop()!;
    let parent = dir;
    try {
      for (const part of parts) {
        parent = await parent.getDirectoryHandle(part);
      }
      const folder = await parent.getDirectoryHandle(name);
      for await (const _ of folder.values()) {
        return;
      }
      await parent.removeEntry(name);
    } catch (err) {
      // A folder git removed already, as `git pack-refs` does, leaves the ones above it to look at
      if (!named(err, 'NotFoundError') && !named(err, 'TypeMismatchError')) {
        throw err;
      }
    }
  }
}
