// Git's own encodings of the objects the workspace keeps (git-objects.ts), so each is named by the
// SHA-1 git names it by: a tree's entries, in git's order, and their bytes; a commit's trees, built
// from a host's listing of its files and checked against the SHA-1s it lists; and the commit object
// of a local commit, the user's change to a library, which the app writes as its author and
// committer.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { GitTree } from '../bundles/git-hosts.ts';
import { objectSha, type PackObject } from './git-pack.ts';

/** Who a local commit's author and committer are. */
export const LOCAL_AUTHOR = { name: 'dagboard.ai', email: 'noreply@dagboard.ai' };
const AUTHOR = `${LOCAL_AUTHOR.name} <${LOCAL_AUTHOR.email}>`;

// A tree's mode, a submodule's, a file's and a symbolic link's, as git writes them in a tree
export const TREE_MODE = '40000';
export const SUBMODULE_MODE = '160000';
export const FILE_MODE = '100644';
export const LINK_MODE = '120000';

/** An entry of a tree, as git keeps it. */
export interface GitTreeEntry {
  mode: string;
  name: string;
  sha: string;
}

/** What a local commit's object holds beside its tree. */
export interface CommitFields {
  /** The commit it changes. */
  parent: string;
  message: string;
  /** When it was made, in RFC 3339. */
  time: string;
}

/**
 * The trees of a commit, by SHA-1, from its files' blobs, which `shas` names where the host's
 * listing doesn't, and its submodules, checked against the folders' SHA-1s the host lists. Rejects
 * with UNAVAILABLE for a file whose SHA-1 neither gives, or a folder whose tree isn't the one listed.
 */
export async function treesOf(repo: string, tree: GitTree, shas: ReadonlyMap<string, string>): Promise<{ root: string; objects: Map<string, GitTreeEntry[]> }> {
  // Each folder's entries, by its path, '' the root's
  const folders = new Map<string, GitTreeEntry[]>([['', []]]);
  const folder = (path: string): GitTreeEntry[] => {
    let entries = folders.get(path);
    if (entries === undefined) {
      entries = [];
      folders.set(path, entries);
      const slash = path.lastIndexOf('/');
      // Its parent's entry is added once its own SHA-1 is known
      folder(slash < 0 ? '' : path.slice(0, slash));
    }
    return entries;
  };
  const add = (path: string, mode: string, sha: string) => {
    const slash = path.lastIndexOf('/');
    folder(slash < 0 ? '' : path.slice(0, slash)).push({ mode: gitMode(mode), name: path.slice(slash + 1), sha });
  };
  for (const file of tree.files) {
    const sha = file.sha ?? shas.get(file.path);
    if (sha === undefined) {
      throw new RpcError(Code.UNAVAILABLE, `${repo} listed no SHA-1 for ${file.path} at ${tree.commit}`);
    }
    add(file.path, file.mode ?? FILE_MODE, sha);
  }
  const listed = new Map<string, string>();
  for (const entry of tree.entries) {
    if (entry.type === 'commit') {
      add(entry.path, SUBMODULE_MODE, entry.sha);
    } else {
      listed.set(entry.path, entry.sha);
      folder(entry.path);
    }
  }
  if (tree.tree !== undefined) {
    listed.set('', tree.tree);
  }
  const objects = new Map<string, GitTreeEntry[]>();
  // The deepest first, so each folder's SHA-1 is known before its parent's
  for (const path of [...folders.keys()].sort((a, b) => depth(b) - depth(a))) {
    const entries = folders.get(path)!.sort(gitOrder);
    const sha = await treeSha(entries);
    if (listed.has(path) && listed.get(path) !== sha) {
      throw new RpcError(Code.UNAVAILABLE, `${repo}'s ${path === '' ? 'tree' : `folder ${path}`} at ${tree.commit} isn't the one its listing names`);
    }
    objects.set(sha, entries);
    if (path !== '') {
      add(path, TREE_MODE, sha);
    }
  }
  return { root: [...objects.keys()].at(-1)!, objects };
}

const depth = (path: string): number => (path === '' ? 0 : path.split('/').length);

// Git's mode without the leading zero hosts list a folder's with
const gitMode = (mode: string): string => mode.replace(/^0+(?=\d)/, '');

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The commit object git names a local commit by: the app is its author and committer, at
// the second it was made
export function commitObject(tree: string, { parent, message, time }: CommitFields): PackObject {
  const seconds = Math.floor(new Date(time).getTime() / 1000);
  return { type: 'commit', bytes: encoder.encode(`tree ${tree}\nparent ${parent}\nauthor ${AUTHOR} ${seconds} +0000\ncommitter ${AUTHOR} ${seconds} +0000\n\n${message}\n`) };
}

// What a local commit's object holds, as commitObject() writes it. Throws INVALID_ARGUMENT, naming
// `where`, for another
export function readCommitObject(bytes: Uint8Array, where: string): CommitFields & { tree: string } {
  const author = AUTHOR.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = new RegExp(`^tree ([0-9a-f]{40})\nparent ([0-9a-f]{40})\nauthor ${author} (\\d+) \\+0000\ncommitter ${author} \\3 \\+0000\n\n([^]*)\n$`, 'u')
    .exec(decoder.decode(bytes));
  if (match === null) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${where} isn't a commit the app made`);
  }
  return { tree: match[1]!, parent: match[2]!, message: match[4]!, time: new Date(Number(match[3]) * 1000).toISOString() };
}

/** Git's order of a tree's entries: by name in bytes, a folder's as if it ended with /. */
export function gitOrder(a: GitTreeEntry, b: GitTreeEntry): number {
  const key = ({ mode, name }: GitTreeEntry) => encoder.encode(mode === TREE_MODE ? `${name}/` : name);
  const [x, y] = [key(a), key(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) {
      return x[i]! - y[i]!;
    }
  }
  return x.length - y.length;
}

/** The SHA-1 git names a tree of these entries by, in git's order. */
export async function treeSha(entries: readonly GitTreeEntry[]): Promise<string> {
  return objectSha({ type: 'tree', bytes: treeBytes(entries) });
}

/** A tree's contents as git keeps them: `<mode> <name>\0` and the entry's SHA-1 in 20 bytes, each. */
export function treeBytes(entries: readonly GitTreeEntry[]): Uint8Array {
  const parts = entries.flatMap(({ mode, name, sha }) => [encoder.encode(`${mode} ${name}\0`), hexBytes(sha)]);
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (bytes.set(part, at), at + part.length), 0);
  return bytes;
}

/** The entries of a tree's contents. Throws INVALID_ARGUMENT, naming `where`, for contents that aren't a tree's. */
export function parseTree(bytes: Uint8Array, where: string): GitTreeEntry[] {
  const entries: GitTreeEntry[] = [];
  for (let at = 0; at < bytes.length;) {
    const space = bytes.indexOf(0x20, at);
    const nul = space < 0 ? -1 : bytes.indexOf(0, space);
    if (nul < 0 || nul + 21 > bytes.length) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${where} holds a tree that isn't one`);
    }
    const sha = [...bytes.subarray(nul + 1, nul + 21)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    entries.push({ mode: decoder.decode(bytes.subarray(at, space)), name: decoder.decode(bytes.subarray(space + 1, nul)), sha });
    at = nul + 21;
  }
  return entries;
}


const hexBytes = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
