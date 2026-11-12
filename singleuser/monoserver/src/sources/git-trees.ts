// The trees the workspace keeps (git-store.ts), walked and changed: the files and blobs a tree
// reaches, by path, and a tree with a file changed, added or deleted, written as new trees named by
// the SHA-1s git would name them by, with the trees above them, as a local commit needs.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { FILE_MODE, gitOrder, LINK_MODE, SUBMODULE_MODE, TREE_MODE, treeSha, type GitTreeEntry } from './git-format.ts';
import type { GitStore } from './git-store.ts';

/**
 * The tree `sha`, or an empty one, with the file at `path` the blob `blob`, and the trees on the
 * way to it written into `trees`, by SHA-1.
 */
export async function withFile(
  workspace: GitStore, sha: string | undefined, [name, ...rest]: string[], blob: string, trees: Map<string, GitTreeEntry[]>,
): Promise<string> {
  const entries = sha === undefined ? [] : (trees.get(sha) ?? (await workspace.tree(sha)));
  if (entries === undefined) {
    throw new RpcError(Code.DATA_LOSS, `The workspace's tree ${sha} isn't kept`);
  }
  const old = entries.find((entry) => entry.name === name);
  const entry: GitTreeEntry = rest.length === 0
    ? { mode: old !== undefined && old.mode !== TREE_MODE && old.mode !== SUBMODULE_MODE ? old.mode : FILE_MODE, name: name!, sha: blob }
    : { mode: TREE_MODE, name: name!, sha: await withFile(workspace, old?.mode === TREE_MODE ? old.sha : undefined, rest, blob, trees) };
  const changed = [...entries.filter((it) => it !== old), entry].sort(gitOrder);
  const tree = await treeSha(changed);
  trees.set(tree, changed);
  return tree;
}

/**
 * The tree `sha` without the file at the path `parts`, kept in `trees` with the trees it changes,
 * or undefined for a tree left empty, which its parent drops, as git keeps no empty folder.
 */
export async function withoutFile(workspace: GitStore, sha: string, [name, ...rest]: string[], trees: Map<string, GitTreeEntry[]>): Promise<string | undefined> {
  const entries = trees.get(sha) ?? (await workspace.tree(sha));
  if (entries === undefined) {
    throw new RpcError(Code.DATA_LOSS, `The workspace's tree ${sha} isn't kept`);
  }
  const old = entries.find((entry) => entry.name === name);
  if (old === undefined || (rest.length > 0) !== (old.mode === TREE_MODE)) {
    return sha;
  }
  const inner = rest.length === 0 ? undefined : await withoutFile(workspace, old.sha, rest, trees);
  if (inner === old.sha) {
    return sha;
  }
  const changed = entries.filter((it) => it !== old);
  if (inner !== undefined) {
    changed.push({ ...old, sha: inner });
    changed.sort(gitOrder);
  }
  if (changed.length === 0) {
    return undefined;
  }
  const tree = await treeSha(changed);
  trees.set(tree, changed);
  return tree;
}

/** The empty tree, kept in `trees`, which a commit that deletes every file has. */
export async function emptyTree(trees: Map<string, GitTreeEntry[]>): Promise<string> {
  const tree = await treeSha([]);
  trees.set(tree, []);
  return tree;
}

/** The files and submodules a tree kept in the workspace reaches, by path, as its trees name them. */
export async function fileEntries(workspace: GitStore, sha: string, prefix = '', paths = new Map<string, GitTreeEntry>()): Promise<Map<string, GitTreeEntry>> {
  const entries = await workspace.tree(sha);
  if (entries === undefined) {
    throw new RpcError(Code.DATA_LOSS, `The workspace's tree ${sha} isn't kept`);
  }
  for (const entry of entries) {
    if (entry.mode === TREE_MODE) {
      await fileEntries(workspace, entry.sha, `${prefix}${entry.name}/`, paths);
    } else {
      paths.set(`${prefix}${entry.name}`, entry);
    }
  }
  return paths;
}

/**
 * The files' blobs a tree kept in the workspace reaches, by path: not its symbolic links, whose
 * blobs hold the paths they point to, which a source never reads as its files.
 */
export async function blobsOf(workspace: GitStore, sha: string, prefix = '', paths = new Map<string, string>()): Promise<Map<string, string>> {
  for (const { mode, name, sha: entry } of (await workspace.tree(sha)) ?? []) {
    if (mode === TREE_MODE) {
      await blobsOf(workspace, entry, `${prefix}${name}/`, paths);
    } else if (mode !== SUBMODULE_MODE && mode !== LINK_MODE) {
      paths.set(`${prefix}${name}`, entry);
    }
  }
  return paths;
}
