// The folder's own git history: a folder on the device that the workspace is kept in is a
// git repo too, whose `.git` the app writes, with a commit of the folder's files after each sync
// that changes them, so the user's own git tools list each save in `git log`. The app writes what
// git itself writes for a commit: the objects, loose and compressed with zlib, the branch's ref,
// and the index, so `git status` in the folder finds it clean.
//
// The repo is the app's when its `.git` has the app's marker, the file `dagboard`, which the app
// writes as it makes the repo, or its config says `[dagboard] history = true`, as the app wrote
// before Chromium refused a page's writes to `.git/config`. The app writes no config,
// which git doesn't need. A `.git` with a config and neither is the user's own, which the app leaves
// alone, and so it does while git holds a lock in the repo, or HEAD names no branch. A folder in a cloud drive gets
// no history, since drive sync clients corrupt `.git`'s many small files under concurrent writes:
// its `.git`, which the app makes the same way, holds only packs, of the workspace's forks (drive/forks.ts).
//
// A commit holds the folder's files but `.git`, those the root's .gitignore leaves out, and the
// system's own, such as .DS_Store, which the sync leaves alone too. Each is mode 100644, since the
// browser can't tell an executable. A commit's author and committer are the app.

import { zlibSync } from 'fflate';
import { concat, hex, hexBytes, sha1, uint32 } from '../../bytes.ts';
import { HISTORY_MARKER, openRepo } from './git.ts';
import { bytesOf, findFile, named, writeFile, type FileHandle, type FolderHandle } from './handles.ts';

/** The folder git keeps a repo in. */
const GIT_DIR = '.git';
/** The branch a repo the app makes starts on. */
export const HISTORY_BRANCH = 'main';
/** Who the app's commits are by. */
const HISTORY_AUTHOR = 'dagboard.ai <noreply@dagboard.ai>';

const MARKER = 'This repo\'s history is kept by dagboard.ai, which commits the folder after each sync that changes it.\n';
const FILE_MODE = '100644';
const TREE_MODE = '40000';
// The locks git holds while it changes the index or a ref
const LOCKS = ['index.lock', 'HEAD.lock', 'config.lock', 'packed-refs.lock'];

/** A file's blob, as a commit last read it. */
export interface KnownBlob {
  size: number;
  lastModified: number;
  sha: string;
}

interface HistoryOptions {
  /** The commit's message, from the paths it changes and those it removes since the branch's commit. */
  message: (changed: string[], removed: string[]) => string;
  /** The commit's time. */
  now: () => Date;
  /** The blobs of the files read before, by path, which a file of the same size and time isn't read again for. The commit updates it. */
  known?: Map<string, KnownBlob>;
}

/**
 * Whether the app may keep the folder's history: it has no `.git`, or one the app made, or began
 * to make, with no config yet. A `.git` that's a file, as a linked worktree's is, is the user's.
 */
export async function canKeepHistory(folder: FolderHandle): Promise<boolean> {
  const dir = await gitDir(folder);
  return dir === undefined || (dir !== 'own' && ((await findFile(dir, 'config')) === undefined || (await (await openRepo(folder))!.keptByApp())));
}

/**
 * Commits the folder's files on the repo's branch, making the repo first where the folder has no
 * `.git`, and answers with the commit's SHA-1: undefined when the files are the branch's already,
 * or the repo is the user's, busy or on no branch, which the next sync tries again.
 */
export async function commitHistory(folder: FolderHandle, { message, now, known = new Map() }: HistoryOptions): Promise<string | undefined> {
  const dir = await makeAppRepo(folder);
  if (dir === undefined || (await gitBusy(dir))) {
    return undefined;
  }
  const repo = (await openRepo(folder))!;
  const { branch, head } = await repo.state();
  if (branch === undefined || (await findFile(dir, `refs/heads/${branch}.lock`)) !== undefined) {
    return undefined;
  }
  const committed = head === undefined ? new Map<string, string>() : await repo.allFiles(head);

  const files = await worktree(folder, await ignoreRules(folder));
  const objects = new Objects(dir);
  const entries: IndexEntry[] = [];
  for (const { path, handle } of files) {
    const state = await handle.getFile();
    const before = known.get(path);
    let sha = before !== undefined && before.size === state.size && before.lastModified === state.lastModified ? before.sha : undefined;
    if (sha === undefined || committed.get(path) !== sha) {
      const bytes = new Uint8Array(await state.arrayBuffer());
      sha = await objects.write('blob', bytes);
    }
    known.set(path, { size: state.size, lastModified: state.lastModified, sha });
    entries.push({ path, sha, size: state.size, lastModified: state.lastModified });
  }
  const paths = new Set(files.map(({ path }) => path));
  [...known.keys()].filter((path) => !paths.has(path)).forEach((path) => known.delete(path));

  const tree = await writeTrees(objects, entries);
  if (head !== undefined && (await repo.treeAt(head)) === tree) {
    return undefined;
  }
  const seconds = Math.floor(now().getTime() / 1000);
  const changed = entries.filter(({ path, sha }) => committed.get(path) !== sha).map(({ path }) => path).sort();
  const removed = [...committed.keys()].filter((path) => !paths.has(path)).sort();
  const commit = await objects.write('commit', text(
    `tree ${tree}\n${head === undefined ? '' : `parent ${head}\n`}author ${HISTORY_AUTHOR} ${seconds} +0000\ncommitter ${HISTORY_AUTHOR} ${seconds} +0000\n\n${message(changed, removed)}\n`,
  ));
  await writeFile(dir, 'index', await indexFile(entries));
  await writeFile(dir, `refs/heads/${branch}`, text(`${commit}\n`));
  return commit;
}

/**
 * The folder's `.git` where the repo is the app's, as its marker or its config says, without
 * writing anything: undefined where the folder has no `.git`, or one of the user's own.
 */
export async function appRepo(folder: FolderHandle): Promise<FolderHandle | undefined> {
  const dir = await gitDir(folder);
  return dir === undefined || dir === 'own' || !(await (await openRepo(folder))!.keptByApp()) ? undefined : dir;
}

/**
 * The folder's `.git` once the repo is the app's, which it makes where the folder has no `.git`,
 * and finishes where it began to make it: undefined for a `.git` of the user's own.
 */
export async function makeAppRepo(folder: FolderHandle): Promise<FolderHandle | undefined> {
  let dir = await gitDir(folder);
  if (dir === 'own') {
    return undefined;
  }
  dir ??= await folder.getDirectoryHandle(GIT_DIR, { create: true });
  if ((await findFile(dir, HISTORY_MARKER)) === undefined) {
    if ((await findFile(dir, 'config')) !== undefined && !(await (await openRepo(folder))!.keptByApp())) {
      return undefined;
    }
    // The marker first, which says the repo is the app's, so a repo half made is finished next time
    await writeFile(dir, HISTORY_MARKER, text(MARKER));
  }
  await makeRepo(dir);
  return dir;
}

/** Whether git holds a lock in the repo whose `.git` is `dir`, on the index, HEAD, the config or the packed refs, as it does while it changes them. */
export async function gitBusy(dir: FolderHandle): Promise<boolean> {
  for (const lock of LOCKS) {
    if ((await findFile(dir, lock)) !== undefined) {
      return true;
    }
  }
  return false;
}

// The folder's `.git` folder, `own` for a `.git` that's a file, or undefined when it has none
async function gitDir(folder: FolderHandle): Promise<FolderHandle | 'own' | undefined> {
  try {
    return await folder.getDirectoryHandle(GIT_DIR);
  } catch (err) {
    if (named(err, 'TypeMismatchError')) {
      return 'own';
    }
    if (named(err, 'NotFoundError')) {
      return undefined;
    }
    throw err;
  }
}

// What else git needs of a repo, which a sync stopped half-way may have left out
async function makeRepo(dir: FolderHandle): Promise<void> {
  if ((await findFile(dir, 'HEAD')) === undefined) {
    await writeFile(dir, 'HEAD', text(`ref: refs/heads/${HISTORY_BRANCH}\n`));
  }
  await dir.getDirectoryHandle('objects', { create: true });
  const refs = await dir.getDirectoryHandle('refs', { create: true });
  await refs.getDirectoryHandle('heads', { create: true });
  await refs.getDirectoryHandle('tags', { create: true });
}

// ** The files ** //

interface WorkFile {
  path: string;
  handle: FileHandle;
}

// The system's files, which the sync leaves alone too, and the copies Chromium writes a file
// through before it swaps them in
const junk = (name: string): boolean => /^(\.ds_store|thumbs\.db|desktop\.ini)$/i.test(name) || name.startsWith('~$') || name.endsWith('.crswap');

// The folder's files that a commit holds, in no order
async function worktree(folder: FolderHandle, ignore: (path: string, dir: boolean) => boolean): Promise<WorkFile[]> {
  const files: WorkFile[] = [];
  const walk = async (dir: FolderHandle, prefix: string) => {
    for await (const handle of dir.values()) {
      const path = `${prefix}${handle.name}`;
      if (handle.name === GIT_DIR || junk(handle.name) || ignore(path, handle.kind === 'directory')) {
        continue;
      }
      if (handle.kind === 'file') {
        files.push({ path, handle });
      } else {
        await walk(handle, `${path}/`);
      }
    }
  };
  await walk(folder, '');
  return files;
}

// The rules of the root's .gitignore: whether git leaves a path out, a folder's with what's in it
async function ignoreRules(folder: FolderHandle): Promise<(path: string, dir: boolean) => boolean> {
  const file = await findFile(folder, '.gitignore');
  const rules = file === undefined ? [] : gitignore(new TextDecoder().decode(await bytesOf(file.handle)));
  return (path, dir) => {
    let ignored = false;
    for (const { pattern, negate, dirOnly, anchored } of rules) {
      if ((!dirOnly || dir) && pattern.test(anchored ? path : path.slice(path.lastIndexOf('/') + 1))) {
        ignored = !negate;
      }
    }
    return ignored;
  };
}

interface IgnoreRule {
  pattern: RegExp;
  negate: boolean;
  dirOnly: boolean;
  anchored: boolean;
}

/**
 * A .gitignore's rules, as git reads them: `#` comments, `!` to take a path back, a trailing `/`
 * for folders alone, a `/` before the end to match from the root, `*`, `?`, `[…]` and `**`.
 */
export function gitignore(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, '');
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const negate = line.startsWith('!');
    line = line.replace(/^[!\\]/, (char) => (char === '!' ? '' : char));
    const dirOnly = line.endsWith('/');
    line = line.replace(/\/+$/, '');
    const anchored = line.includes('/');
    line = line.replace(/^\//, '');
    if (line !== '') {
      rules.push({ pattern: globPattern(line), negate, dirOnly, anchored });
    }
  }
  return rules;
}

function globPattern(glob: string): RegExp {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === '*' && glob[i + 1] === '*' && (i === 0 || glob[i - 1] === '/') && (i + 2 === glob.length || glob[i + 2] === '/')) {
      // `**/` matches any folders, and a trailing `**` everything inside
      source += i + 2 === glob.length ? '.*' : '(?:.*/)?';
      i += 2;
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else if (char === '[' && glob.indexOf(']', i + 2) > 0) {
      const end = glob.indexOf(']', i + 2);
      source += `[${glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
      i = end;
    } else if (char === '\\' && i + 1 < glob.length) {
      source += escape(glob[++i]!);
    } else {
      source += escape(char);
    }
  }
  return new RegExp(`^${source}$`, 'u');
}

const escape = (char: string): string => char.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&');

// ** Git's formats ** //

type ObjectType = 'blob' | 'tree' | 'commit';

/** The repo's objects, written loose, each once, in the `.git` folder it's made with. */
export class Objects {
  private readonly dir: FolderHandle;

  constructor(dir: FolderHandle) {
    this.dir = dir;
  }

  /** Writes the object unless the repo has it loose already, and answers with its SHA-1. */
  async write(type: ObjectType, bytes: Uint8Array): Promise<string> {
    const whole = concat([text(`${type} ${bytes.length}\0`), bytes]);
    const sha = hex(await sha1(whole));
    const path = `objects/${sha.slice(0, 2)}/${sha.slice(2)}`;
    if ((await findFile(this.dir, path)) === undefined) {
      await writeFile(this.dir, path, zlibSync(whole));
    }
    return sha;
  }
}

interface IndexEntry {
  path: string;
  sha: string;
  size: number;
  lastModified: number;
}

// The trees of the files, each folder's once its own are written, and the root's SHA-1
async function writeTrees(objects: Objects, entries: readonly IndexEntry[]): Promise<string> {
  const folders = new Map<string, { mode: string; name: string; sha: string }[]>([['', []]]);
  const folder = (path: string) => {
    let found = folders.get(path);
    if (found === undefined) {
      found = [];
      folders.set(path, found);
      folder(parentOf(path));
    }
    return found;
  };
  for (const { path, sha } of entries) {
    folder(parentOf(path)).push({ mode: FILE_MODE, name: path.slice(path.lastIndexOf('/') + 1), sha });
  }
  let root = '';
  // The deepest first, so each folder's SHA-1 is known before its parent's
  for (const path of [...folders.keys()].sort((a, b) => depth(b) - depth(a))) {
    const tree = folders.get(path)!.sort((a, b) => compareBytes(treeKey(a), treeKey(b)));
    const sha = await objects.write('tree', concat(tree.flatMap(({ mode, name, sha: entry }) => [text(`${mode} ${name}\0`), hexBytes(entry)])));
    if (path === '') {
      root = sha;
    } else {
      folder(parentOf(path)).push({ mode: TREE_MODE, name: path.slice(path.lastIndexOf('/') + 1), sha });
    }
  }
  return root;
}

const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0));
const depth = (path: string): number => (path === '' ? 0 : path.split('/').length);
// Git's order of a tree's entries: by name in bytes, a folder's as if it ended with /
const treeKey = ({ mode, name }: { mode: string; name: string }): Uint8Array => text(mode === TREE_MODE ? `${name}/` : name);

// The index, version 2, of the files as the commit holds them, so `git status` finds them committed.
// The browser gives a file's time alone, so the other fields of its stat are 0, which makes git
// compare the file's contents once, and then keep its own stat of it
async function indexFile(entries: readonly IndexEntry[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [text('DIRC'), uint32(2), uint32(entries.length)];
  const sorted = entries.map((entry) => ({ ...entry, name: text(entry.path) })).sort((a, b) => compareBytes(a.name, b.name));
  for (const { name, sha, size, lastModified } of sorted) {
    const seconds = Math.floor(lastModified / 1000);
    const nanos = (lastModified % 1000) * 1_000_000;
    const stat = [seconds, nanos, seconds, nanos, 0, 0, 0o100644, 0, 0, size >>> 0].map(uint32);
    const flags = new Uint8Array(2);
    new DataView(flags.buffer).setUint16(0, Math.min(name.length, 0xfff));
    // Each entry is padded with 1 to 8 NULs to a multiple of 8 bytes
    const length = 62 + name.length;
    parts.push(...stat, hexBytes(sha), flags, name, new Uint8Array(8 - (length % 8)));
  }
  const body = concat(parts);
  return concat([body, await sha1(body)]);
}

const encoder = new TextEncoder();
const text = (value: string): Uint8Array => encoder.encode(value);

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return a[i]! - b[i]!;
    }
  }
  return a.length - b.length;
}
