// A fork as a branch of the workspace's own git: the user's commits on a git library, which only
// the workspace has (git-local-commits.ts), kept as a ref of the repo the workspace is kept in,
//
//   refs/dagboard/forks/<workspace's branch>/<local branch>
//
// beside its branch rather than in it, so the workspace's branch and the repo's default branch read
// as they do without forks.
//
// The user's commits can't go there as they are: the first one's parent is the library repo's
// commit, whose history the workspace's repo doesn't have, and the workspace keeps only the files
// the app reads of a library, so a tree's other files are SHA-1s without their bytes. A git server
// takes no commit whose objects it doesn't have. So the ref holds a copy of the fork, one commit
// for each of the user's, on top of one for the library repo's commit they start on, which has no
// parent. Each copy's tree is the commit's tree with the files the workspace keeps, and FORK_FILE,
// which names the commit it copies and lists that commit's whole tree, each file by its path, mode
// and SHA-1, so a reader rebuilds the commit's trees from the list and the blobs the copy carries,
// and the commit from the commit object the file gives, each named by the SHA-1 git names it by,
// which the reader checks. A copy's commit is the commit it copies, on the copy before it and with
// its own tree, so the ref's history reads as the user's, with their messages and times, and two
// browsers that keep the same fork write the same copies.
//
// A reader reads the copies back from the tip to the copy of the repo's commit, the one whose
// FORK_FILE gives no commit object, and no further. So a host whose API can't write a commit with
// no parent, or a tree as it is, can keep each copy as a commit of its own on whatever commit it
// starts from, with more files in its tree: the reader reads only FORK_FILE and the blobs it lists.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { compare } from '../bundles/files.ts';
import { LOCAL_AUTHOR, gitOrder, parseTree, TREE_MODE, treeBytes, type GitTreeEntry } from './git-format.ts';
import { objectSha, type PackObject } from './git-pack.ts';

/** The refs of the forks of a workspace kept on `branch`, each the prefix's and its local branch's name. */
export const forkRefs = (branch: string): string => `refs/dagboard/forks/${branch}/`;

/** The file at the top of each copy's tree that says what commit it copies. */
export const FORK_FILE = '.dagboard-fork.json';

/** What a fork's ref is written from: the user's last commit on its local branch, and the repo's commit the branch starts on. */
export interface ForkPin {
  /** The library's repo, `<host>/<path>`, which the first copy's message names. */
  repo: string;
  commit: string;
  base: { commit: string; tree: string };
}

/** A fork's ref's commit and the objects it reaches, by SHA-1. */
export interface ForkCopy {
  tip: string;
  objects: Map<string, PackObject>;
}

// FORK_FILE's contents: the commit copied, its commit object where it's the user's, and its tree's
// files, folders that hold none, and submodules, as [path, mode, SHA-1], by path
interface ForkFile {
  fork: 1;
  commit: string;
  object?: string;
  tree: [string, string, string][];
}

/**
 * Whether git takes `name` as the last part of a ref, as a local branch's name is:
 * letters, marks, digits, `.`, `_` and `-`, not `.` first, with no `..`, and not ending in `.lock`.
 */
export function isForkName(name: string): boolean {
  return /^[\p{L}\p{M}\p{N}_-][\p{L}\p{M}\p{N}._-]*$/u.test(name) && !name.includes('..') && !name.endsWith('.lock');
}

/**
 * The copy of a fork for its ref, from `objects`, by SHA-1, which hold its commits back to
 * `base`, as git's commit objects, and every tree of them, with the blobs the workspace keeps.
 * Throws INVALID_ARGUMENT for a commit or tree they don't hold, or a tree that has a FORK_FILE of its own.
 */
export async function forkCopy(objects: ReadonlyMap<string, PackObject>, { repo, commit, base }: ForkPin): Promise<ForkCopy> {
  const fail = (why: string) => new RpcError(Code.INVALID_ARGUMENT, `The fork ${commit} of ${repo} can't be written as a branch: ${why}`);
  // The user's commits, oldest first
  const commits: { sha: string; text: string; tree: string }[] = [];
  for (let at = commit; at !== base.commit;) {
    const object = objects.get(at);
    if (object?.type !== 'commit' || commits.length > objects.size) {
      throw fail(`the workspace has no commit ${at} of it`);
    }
    const text = decoder.decode(object.bytes);
    const { tree, parents } = commitHeaders(text);
    if (tree === undefined || parents.length !== 1) {
      throw fail(`its commit ${at} isn't one the app made`);
    }
    commits.unshift({ sha: at, text, tree });
    at = parents[0]!;
  }
  if (commits.length === 0) {
    throw fail("it's the repo's own commit");
  }
  const out = new Map<string, PackObject>();
  const add = async (object: PackObject): Promise<string> => {
    const sha = await objectSha(object);
    out.set(sha, object);
    return sha;
  };
  // Each copy's tree: FORK_FILE, and the files of the tree whose blobs the workspace keeps
  const copied = async (tree: string, file: Omit<ForkFile, 'fork' | 'tree'>): Promise<string> => {
    const entries = await treeFiles(objects, tree, fail);
    if (entries.some(([path]) => path === FORK_FILE)) {
      throw fail(`its tree has a file ${FORK_FILE} of its own`);
    }
    const kept: [string, string, string][] = [];
    for (const [path, mode, sha] of entries) {
      const blob = objects.get(sha);
      if (mode !== TREE_MODE && blob?.type === 'blob') {
        kept.push([path, mode, sha]);
        out.set(sha, blob);
      }
    }
    const listed: ForkFile = { fork: 1, ...file, tree: entries };
    const own = await add({ type: 'blob', bytes: encoder.encode(`${JSON.stringify(listed, null, 1)}\n`) });
    const { root, trees } = await treesOf([...kept, [FORK_FILE, FILE_MODE, own]]);
    trees.forEach((object, sha) => out.set(sha, object));
    return root;
  };
  // The repo's commit, at the time of the user's first, as the app's
  const { seconds } = commitHeaders(commits[0]!.text);
  const author = `${LOCAL_AUTHOR.name} <${LOCAL_AUTHOR.email}> ${seconds ?? 0} +0000`;
  let tip = await add({
    type: 'commit',
    bytes: encoder.encode(`tree ${await copied(base.tree, { commit: base.commit })}\nauthor ${author}\ncommitter ${author}\n\n${repo} at ${base.commit}\n`),
  });
  for (const { sha, text } of commits) {
    const tree = await copied(commitHeaders(text).tree!, { commit: sha, object: text });
    tip = await add({ type: 'commit', bytes: encoder.encode(withHeaders(text, tree, tip)) });
  }
  return { tip, objects: out };
}

/**
 * The git objects of the fork whose ref is at `tip`, from `objects`, by SHA-1, which hold the
 * copies the ref reaches: the user's commits, as git's commit objects, and the trees of those
 * commits and of the repo's commit they start on, rebuilt from each copy's FORK_FILE, with the
 * blobs the copies carry. Each commit object is checked against the SHA-1 its copy names it by, and
 * each tree it names against the one rebuilt, so what a bundle's pack carries of a fork, which the
 * workspace checks again as it keeps it, comes out. Throws INVALID_ARGUMENT, naming `where`, for a
 * copy that isn't one.
 */
export async function forkObjects(objects: ReadonlyMap<string, PackObject>, tip: string, where: string): Promise<Map<string, PackObject>> {
  const fail = (why: string) => new RpcError(Code.INVALID_ARGUMENT, `${where} isn't a fork the app wrote: ${why}`);
  const out = new Map<string, PackObject>();
  for (let at: string | undefined = tip, seen = 0; at !== undefined; seen += 1) {
    const copy = objects.get(at);
    if (copy?.type !== 'commit' || seen > objects.size) {
      throw fail(`it has no commit ${at}`);
    }
    const { tree, parents } = commitHeaders(decoder.decode(copy.bytes));
    const top = tree === undefined ? undefined : objects.get(tree);
    const own = top?.type === 'tree' ? parseTree(top.bytes, where).find(({ name, mode }) => name === FORK_FILE && mode !== TREE_MODE) : undefined;
    const file = own === undefined ? undefined : objects.get(own.sha);
    if (file?.type !== 'blob' || parents.length > 1) {
      throw fail(`its commit ${at} has no ${FORK_FILE}`);
    }
    const listed = readForkFile(file.bytes, fail);
    const { root, trees } = await treesOf(listed.tree);
    trees.forEach((object, sha) => out.set(sha, object));
    for (const [, mode, sha] of listed.tree) {
      const blob = objects.get(sha);
      if (mode !== TREE_MODE && blob?.type === 'blob') {
        out.set(sha, blob);
      }
    }
    if (listed.object === undefined) {
      // The copy of the repo's commit, which the user's first follows: the fork starts there
      break;
    }
    const object: PackObject = { type: 'commit', bytes: encoder.encode(listed.object) };
    if ((await objectSha(object)) !== listed.commit || commitHeaders(listed.object).tree !== root) {
      throw fail(`its copy of ${listed.commit} isn't that commit`);
    }
    out.set(listed.commit, object);
    at = parents[0];
  }
  return out;
}

/**
 * Whether `bytes`, a copy's FORK_FILE, is that of a copy of one of the user's commits, which the
 * copy of the commit it follows comes before: false for the copy of the repo's commit the fork
 * starts on, and for a file that isn't one.
 */
export function copiesOwnCommit(bytes: Uint8Array): boolean {
  try {
    const { object } = JSON.parse(decoder.decode(bytes)) as { object?: unknown };
    return typeof object === 'string';
  } catch {
    return false;
  }
}

// FORK_FILE's contents, checked to be its shape
function readForkFile(bytes: Uint8Array, fail: (why: string) => RpcError): ForkFile {
  let read: unknown;
  try {
    read = JSON.parse(decoder.decode(bytes));
  } catch {
    throw fail(`its ${FORK_FILE} isn't JSON`);
  }
  const { fork, commit, object, tree } = (typeof read === 'object' && read !== null ? read : {}) as Partial<Record<keyof ForkFile, unknown>>;
  const isSha = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
  const entries = Array.isArray(tree) ? tree : [];
  if (fork !== 1 || !isSha(commit) || (object !== undefined && typeof object !== 'string') || !Array.isArray(tree)
    || !entries.every((entry) => Array.isArray(entry) && entry.length === 3 && isPath(entry[0]) && /^[0-7]{5,6}$/.test(String(entry[1])) && isSha(entry[2]))) {
    throw fail(`its ${FORK_FILE} doesn't hold {"fork": 1, "commit", "object"?, "tree": [[path, mode, sha]]}`);
  }
  return { fork, commit, ...(object !== undefined && { object: object as string }), tree: entries as [string, string, string][] };
}

const isPath = (value: unknown): value is string => typeof value === 'string' && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

// A tree's files, folders that hold none, and submodules, by path, from `objects`
async function treeFiles(objects: ReadonlyMap<string, PackObject>, tree: string, fail: (why: string) => RpcError): Promise<[string, string, string][]> {
  const files: [string, string, string][] = [];
  const walk = (sha: string, prefix: string) => {
    const object = objects.get(sha);
    if (object?.type !== 'tree') {
      throw fail(`the workspace has no tree ${sha}${prefix === '' ? '' : ` of its folder ${prefix.slice(0, -1)}`}`);
    }
    const entries = parseTree(object.bytes, `the tree ${sha}`);
    if (entries.length === 0 && prefix !== '') {
      files.push([prefix.slice(0, -1), TREE_MODE, sha]);
    }
    for (const { mode, name, sha: entry } of entries) {
      if (mode === TREE_MODE) {
        walk(entry, `${prefix}${name}/`);
      } else {
        files.push([`${prefix}${name}`, mode, entry]);
      }
    }
  };
  walk(tree, '');
  return files.sort(([a], [b]) => compare(a, b));
}

// The trees of these files, folders that hold none, and submodules, as git builds them: the root's
// SHA-1, and each tree's object by its own
async function treesOf(files: readonly [string, string, string][]): Promise<{ root: string; trees: Map<string, PackObject> }> {
  const folders = new Map<string, GitTreeEntry[]>([['', []]]);
  const folder = (path: string): GitTreeEntry[] => {
    let entries = folders.get(path);
    if (entries === undefined) {
      entries = [];
      folders.set(path, entries);
      folder(parentOf(path));
    }
    return entries;
  };
  const trees = new Map<string, PackObject>();
  for (const [path, mode, sha] of files) {
    folder(parentOf(path)).push({ mode, name: path.slice(path.lastIndexOf('/') + 1), sha });
    if (mode === TREE_MODE) {
      // A folder that holds nothing, whose tree is the empty one
      trees.set(sha, { type: 'tree', bytes: new Uint8Array() });
    }
  }
  let root = '';
  // The deepest first, so each folder's SHA-1 is known before its parent's
  for (const path of [...folders.keys()].sort((a, b) => depth(b) - depth(a))) {
    const object: PackObject = { type: 'tree', bytes: treeBytes(folders.get(path)!.sort(gitOrder)) };
    const sha = await objectSha(object);
    trees.set(sha, object);
    if (path === '') {
      root = sha;
    } else {
      folder(parentOf(path)).push({ mode: TREE_MODE, name: path.slice(path.lastIndexOf('/') + 1), sha });
    }
  }
  return { root, trees };
}

const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const depth = (path: string): number => (path === '' ? 0 : path.split('/').length);

// A commit object's tree, parents and committer's time in seconds
function commitHeaders(text: string): { tree?: string; parents: string[]; seconds?: number } {
  const head = text.slice(0, Math.max(0, text.indexOf('\n\n')));
  const tree = /^tree ([0-9a-f]{40})$/m.exec(head)?.[1];
  const seconds = /^committer .* (\d+) [+-]\d{4}$/m.exec(head)?.[1];
  return {
    ...(tree !== undefined && { tree }), parents: [...head.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((match) => match[1]!),
    ...(seconds !== undefined && { seconds: Number(seconds) }),
  };
}

// A commit object's text with another tree and parent, its other headers and message as they are
function withHeaders(text: string, tree: string, parent: string): string {
  const split = text.indexOf('\n\n');
  const rest = text.slice(0, split).split('\n').filter((line) => !line.startsWith('tree ') && !line.startsWith('parent '));
  return [`tree ${tree}`, `parent ${parent}`, ...rest].join('\n') + text.slice(split);
}

const FILE_MODE = '100644';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
