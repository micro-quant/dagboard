// The copies of the workspace's forks (sources/git-fork-refs.ts) as a host's REST API writes and
// reads them, where the workspace is kept in a repo on GitHub or GitLab (github.ts, gitlab.ts).
//
// A write gets each ref's copies as git objects, by SHA-1: copyChain() lays them out oldest first,
// each commit with its object's text and its tree's files, by path, which a host's API takes as a
// tree of paths. A read gets each copy's FORK_FILE and the blobs its tree holds from the host, and
// readCopies() gives them as the reader reads them (forkObjects): each copy's commit, under the
// SHA-1 the ref names it by, with a tree that holds FORK_FILE and a parent, the copy before it,
// and the blobs by their SHA-1s. The reader reads nothing else of a copy, and checks what it
// rebuilds from them by SHA-1, so a host that can't give a copy's own objects back, as GitLab's
// API can't, gives them so too.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { FILE_MODE, parseTree, TREE_MODE, treeBytes } from '../../../sources/git-format.ts';
import { FORK_FILE } from '../../../sources/git-fork-refs.ts';
import { objectSha, type PackObject } from '../../../sources/git-pack.ts';

/** A file of a copy's tree: its mode and its blob's SHA-1. */
export interface CopyFile {
  mode: string;
  sha: string;
}

/** A copy's commit, as a write takes it. */
export interface CopyCommit {
  sha: string;
  /** The copy before it, or none for the first, the copy of the repo's commit. */
  parent?: string;
  /** Its commit object's text. */
  text: string;
  tree: string;
  /** Its tree's files, by path. */
  files: Map<string, CopyFile>;
}

/** What a host gives of a copy, as a read takes it. */
export interface ReadCopy {
  /** The SHA-1 the ref names the copy by. */
  sha: string;
  /** The copy before it, by the SHA-1 the ref names it by, or none for the first. */
  parent?: string;
  /** Its FORK_FILE's bytes. */
  fork: Uint8Array;
  /** The other blobs its tree holds. */
  blobs: Uint8Array[];
}

/**
 * The copies a ref at `tip` reaches, oldest first, from `objects`, by SHA-1, which hold them
 * all, back to the first. FAILED_PRECONDITION, naming `where`, for a copy they don't hold.
 */
export function copyChain(objects: ReadonlyMap<string, PackObject>, tip: string, where: string): CopyCommit[] {
  const fail = (why: string) => new RpcError(Code.FAILED_PRECONDITION, `The app can't write the fork ${where}: ${why}`);
  const chain: CopyCommit[] = [];
  for (let at: string | undefined = tip; at !== undefined;) {
    const object = objects.get(at);
    if (object?.type !== 'commit' || chain.length > objects.size) {
      throw fail(`it has no commit ${at}`);
    }
    const text = decoder.decode(object.bytes);
    const head = text.slice(0, Math.max(0, text.indexOf('\n\n')));
    const tree = /^tree ([0-9a-f]{40})$/m.exec(head)?.[1];
    const parents = [...head.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((match) => match[1]!);
    if (tree === undefined || parents.length > 1) {
      throw fail(`its commit ${at} isn't a copy`);
    }
    const files = new Map<string, CopyFile>();
    const walk = (sha: string, prefix: string) => {
      const listed = objects.get(sha);
      if (listed?.type !== 'tree') {
        throw fail(`it has no tree ${sha}`);
      }
      for (const { mode, name, sha: entry } of parseTree(listed.bytes, where)) {
        if (mode === TREE_MODE) {
          walk(entry, `${prefix}${name}/`);
        } else if (objects.get(entry)?.type === 'blob') {
          files.set(`${prefix}${name}`, { mode, sha: entry });
        } else {
          throw fail(`it has no blob ${entry} of ${prefix}${name}`);
        }
      }
    };
    walk(tree, '');
    chain.unshift({ sha: at, ...(parents[0] !== undefined && { parent: parents[0] }), text, tree, files });
    at = parents[0];
  }
  return chain;
}

/** The objects of these copies as the reader reads them, the module's header says how, by SHA-1. */
export async function readCopies(copies: readonly ReadCopy[]): Promise<Map<string, PackObject>> {
  const out = new Map<string, PackObject>();
  const add = async (object: PackObject): Promise<string> => {
    const sha = await objectSha(object);
    out.set(sha, object);
    return sha;
  };
  for (const { sha, parent, fork, blobs } of copies) {
    for (const bytes of blobs) {
      await add({ type: 'blob', bytes });
    }
    const tree = await add({ type: 'tree', bytes: treeBytes([{ mode: FILE_MODE, name: FORK_FILE, sha: await add({ type: 'blob', bytes: fork }) }]) });
    out.set(sha, { type: 'commit', bytes: encoder.encode(`tree ${tree}\n${parent === undefined ? '' : `parent ${parent}\n`}\n`) });
  }
  return out;
}

/** Who made a commit, and when, as a host's API takes it. */
export interface CommitPerson {
  name: string;
  email: string;
  /** In ISO 8601, with the commit's own offset from UTC. */
  date: string;
}

/**
 * A copy's commit object's author, committer and message, as GitHub's API takes them to write that
 * object, or undefined for one with another header, which it can't.
 */
export function commitParts(text: string): { author: CommitPerson; committer: CommitPerson; message: string } | undefined {
  const split = text.indexOf('\n\n');
  const lines = text.slice(0, split).split('\n').filter((line) => !line.startsWith('tree ') && !line.startsWith('parent '));
  const [author, committer] = lines.map(personOf);
  if (split < 0 || lines.length !== 2 || author === undefined || committer === undefined || !lines[0]!.startsWith('author ') || !lines[1]!.startsWith('committer ')) {
    return undefined;
  }
  return { author, committer, message: text.slice(split + 2) };
}

// An author's or committer's line: `<name> <<email>> <seconds> <offset>`
function personOf(line: string): CommitPerson | undefined {
  const match = /^(?:author|committer) ([^<\n]+?) <([^<>\n]*)> (\d+) ([+-])(\d\d)(\d\d)$/.exec(line);
  if (match === null) {
    return undefined;
  }
  const [, name, email, seconds, sign, hours, minutes] = match;
  const offset = (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
  const local = new Date((Number(seconds) + offset * 60) * 1000).toISOString().slice(0, 19);
  return { name: name!, email: email!, date: `${local}${offset === 0 ? 'Z' : `${sign}${hours}:${minutes}`}` };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
