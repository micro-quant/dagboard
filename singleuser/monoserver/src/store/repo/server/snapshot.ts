// A commit's snapshot, as one fetch of it with a depth of 1 reads it: the upload-pack request
// that asks for it, the snapshot read from the pack the server sends, and its files, as a source's
// tree lists them and as a branch's head does.

import { Code } from '@microquant/contracts/rpc';
import type { TreeEntry, TreeFile } from '../../../bundles/git-hosts.ts';
import { FILE_MODE, parseTree, SUBMODULE_MODE, TREE_MODE, type GitTreeEntry } from '../../../sources/git-format.ts';
import type { PackObject } from '../../../sources/git-pack.ts';
import { DriveError } from '../../drive/api.ts';
import type { RepoFile } from '../api.ts';
import { concat, flush, pktLine } from '../wire.ts';
import { AGENT } from './advertised.ts';

/** A symbolic link's mode. */
const LINK_MODE = '120000';
/** The modes of a tree's files, as git writes them: a file, an executable and a symbolic link. */
export const FILE_MODES = new Set([FILE_MODE, '100755', LINK_MODE]);

/** A commit as a fetch read it: its tree and time, and the trees and blobs it reaches. */
export interface Snapshot {
  commit: string;
  tree: string;
  time: number;
  trees: Map<string, GitTreeEntry[]>;
  blobs: Map<string, Uint8Array>;
}

/**
 * The upload-pack request for `commit`, with a depth of 1 where the server can shallow, and the
 * capabilities of those it advertised that the app asks for.
 */
export function fetchRequest(commit: string, capabilities: Set<string>): Uint8Array {
  const wants = ['ofs-delta', 'no-progress'].filter((capability) => capabilities.has(capability));
  return concat([
    pktLine(`want ${commit} ${[...wants, AGENT].join(' ')}\n`),
    ...(capabilities.has('shallow') ? [pktLine('deepen 1\n')] : []),
    flush(),
    pktLine('done\n'),
  ]);
}

/**
 * The upload-pack request for `commits` with all their history, and the capabilities of those it
 * advertised that the app asks for.
 */
export function historyRequest(commits: readonly string[], capabilities: Set<string>): Uint8Array {
  const wants = ['ofs-delta', 'no-progress'].filter((capability) => capabilities.has(capability));
  return concat([...commits.map((commit, i) => pktLine(`want ${commit}${i === 0 ? ` ${[...wants, AGENT].join(' ')}` : ''}\n`)), flush(), pktLine('done\n')]);
}

/**
 * The snapshot of `commit` from the objects of the pack the repo `where` sent for it. UNAVAILABLE
 * where the pack lacks the commit or its tree.
 */
export function readSnapshot(objects: Map<string, PackObject>, commit: string, where: string): Snapshot {
  const made = objects.get(commit);
  if (made?.type !== 'commit') {
    throw new DriveError(Code.UNAVAILABLE, `${where} didn't send the commit ${commit}`);
  }
  const text = decoder.decode(made.bytes);
  const tree = /^tree ([0-9a-f]{40})$/m.exec(text)?.[1];
  const time = Number(/^committer .* (\d+) [+-]\d{4}$/m.exec(text)?.[1] ?? 0) * 1000;
  if (tree === undefined) {
    throw new DriveError(Code.UNAVAILABLE, `${where} sent a commit ${commit} with no tree`);
  }
  const snapshot: Snapshot = { commit, tree, time, trees: new Map(), blobs: new Map() };
  for (const [sha, { type, bytes }] of objects) {
    if (type === 'tree') {
      snapshot.trees.set(sha, parseTree(bytes, where));
    } else if (type === 'blob') {
      snapshot.blobs.set(sha, bytes);
    }
  }
  if (!snapshot.trees.has(tree)) {
    throw new DriveError(Code.UNAVAILABLE, `${where} didn't send the tree of ${commit}`);
  }
  return snapshot;
}

/** What a source reads of a snapshot: its files and folders with their paths, and each file's bytes the snapshot has, by its path. */
interface SourceEntries {
  files: TreeFile[];
  entries: TreeEntry[];
  bytes: Map<string, Uint8Array>;
}

/** The snapshot's tree as a source lists it: folders, submodules' commits, and files, with symbolic links marked. */
export function sourceEntries(snapshot: Snapshot): SourceEntries {
  const files: TreeFile[] = [];
  const entries: TreeEntry[] = [];
  const bytes = new Map<string, Uint8Array>();
  const walk = (tree: string, prefix: string) => {
    for (const { mode, name: entry, sha } of snapshot.trees.get(tree) ?? []) {
      const at = `${prefix}${entry}`;
      if (mode === TREE_MODE) {
        entries.push({ path: at, type: 'tree', mode, sha });
        walk(sha, `${at}/`);
      } else if (mode === SUBMODULE_MODE) {
        entries.push({ path: at, type: 'commit', mode, sha });
      } else if (FILE_MODES.has(mode)) {
        const blob = snapshot.blobs.get(sha);
        if (blob !== undefined) {
          bytes.set(at, blob);
        }
        files.push({ path: at, sha, mode, size: blob?.length ?? 0, ...(mode === LINK_MODE && { link: true as const }) });
      }
    }
  };
  walk(snapshot.tree, '');
  return { files, entries, bytes };
}

/** The snapshot's files as a branch's head lists them, by their paths: each one's SHA-1 and size. */
export function headFiles(snapshot: Snapshot): Map<string, RepoFile> {
  const files = new Map<string, RepoFile>();
  const walk = (tree: string, prefix: string) => {
    for (const { mode, name, sha } of snapshot.trees.get(tree) ?? []) {
      if (mode === TREE_MODE) {
        walk(sha, `${prefix}${name}/`);
      } else if (FILE_MODES.has(mode)) {
        files.set(`${prefix}${name}`, { sha, size: snapshot.blobs.get(sha)?.length ?? 0 });
      }
    }
  };
  walk(snapshot.tree, '');
  return files;
}

const decoder = new TextDecoder();
