// What a host's listing of a repo reads as, whichever host it is: the tree at one commit, its
// files and its other entries, and the repo's tags with the commits they name. Also a listing the
// app's build gives, of a tree at a commit it names, in the shorter form it keeps it in.

/** A file of a repo's tree, with its size, its blob's SHA-1 and git's mode where the host says, and whether it's a symbolic link. */
export interface TreeFile {
  path: string;
  size?: number;
  sha?: string;
  mode?: string;
  link?: true;
}

/** An entry of a repo's tree that isn't a file: a folder, or a submodule's commit, with its SHA-1 and git's mode. */
export interface TreeEntry {
  path: string;
  type: 'tree' | 'commit';
  mode: string;
  sha: string;
}

// A symbolic link's mode in git's trees
const LINK_MODE = '120000';

/** A repo's tree at one commit. */
export interface GitTree {
  /** The branch, tag or commit asked for, or the default branch's name. */
  ref: string;
  /** The commit it resolved to, its full sha. */
  commit: string;
  files: TreeFile[];
  /** Its folders and submodules, with their SHA-1s, where the host lists them. */
  entries: TreeEntry[];
  /** The SHA-1 of the commit's tree, where the host says. */
  tree?: string;
  /** A file's bytes at that commit, or undefined when it has more than `limit`. Rejects as the host's answers do. */
  read(path: string, limit?: number): Promise<Uint8Array | undefined>;
  /**
   * The messages of the commits from `base` to this one, oldest first, as the host compares them,
   * in one API request. NOT_FOUND when the host no longer has `base`.
   */
  commitsSince(base: string): Promise<string[]>;
}

/** A repo's tags, each with its commit, as its host lists them, and its default branch's head. */
export interface RepoVersions {
  tags: { name: string; commit: string }[];
  head: { branch: string; commit: string };
}

/** An entry of a tree as a host lists it: GitHub names its SHA-1 `sha`, and GitLab `id`, which its module renames. */
export interface Listed {
  path: string;
  type: string;
  size?: number;
  mode?: string;
  sha?: string;
}

/**
 * An entry of a listing the app's build gives, as GitHub's recursive listing names it: its path,
 * git's mode, its SHA-1, and a file's size, which a folder's and a submodule's leave out.
 */
export type ListedEntry = readonly [path: string, mode: string, sha: string, size?: number];

/** A repo's tree at a commit, as the app's build lists it: the ref it was listed at, its commit, and all its entries. */
export interface ListedTree {
  /** The branch or tag it was listed at, such as a release tag. */
  ref: string;
  /** The commit it resolved to, its full sha. */
  commit: string;
  entries: readonly ListedEntry[];
}

// The type GitHub's listing gives an entry of `mode`: a folder's, a submodule's, or a file's
const typeOfMode = (mode: string): string => (/^0*40000$/.test(mode) ? 'tree' : mode === '160000' ? 'commit' : 'blob');

/** The entries of a listing the app's build gives, as a host lists them. */
export const listedEntries = ({ entries }: ListedTree): Listed[] =>
  entries.map(([path, mode, sha, size]) => ({ path, type: typeOfMode(mode), mode, sha, ...(size !== undefined && { size }) }));

/** A file a host lists. */
export const fileOf = ({ path, size, mode, sha }: Listed): TreeFile => ({
  path, ...(size !== undefined && { size }), ...(typeof sha === 'string' && { sha }), ...(typeof mode === 'string' && { mode }),
  ...(mode === LINK_MODE && { link: true as const }),
});

/** The folders and submodules a host lists, with their SHA-1s. */
export const entriesOf = (listed: Listed[]): TreeEntry[] =>
  listed.flatMap(({ path, type, mode, sha }) =>
    ((type === 'tree' || type === 'commit') && typeof mode === 'string' && typeof sha === 'string' ? [{ path, type, mode, sha }] : []));

/** The tags a host listed that name a commit. */
export const tagsOf = (listed: { name?: string; commit?: string }[]): RepoVersions['tags'] =>
  (Array.isArray(listed) ? listed : []).flatMap(({ name, commit }) =>
    (typeof name === 'string' && typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit) ? [{ name, commit }] : []));
