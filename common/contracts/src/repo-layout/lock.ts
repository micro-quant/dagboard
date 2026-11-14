// The lock's `commits`, in `.dagboard/lock.json`: the git libraries' commits the dagboards pin,
// with the tree and the local branch a bundle's git objects carry of each, and the one commit of
// each library that the dagboards' files name by the library alone. Its writer sorts and checks
// the pins, its reader checks the lock's JSON, and withLibraries picks each library's commit.

import { isCommit, isPublishedNamespace } from '../sources.ts';
import { RepoLayoutError } from './errors.ts';

/**
 * A git library's commit that the repo's dagboards pin, in the lock's `commits`, with the
 * tag it had when it was picked: the tag is for display only, since tags move, and the commit
 * always wins. A bundle that carries the commit's git objects names its tree too.
 */
export interface PinnedCommit {
  /** The repo on GitHub or GitLab, its namespace `<host>/<path>` in lower case (publishedNamespace). */
  repo: string;
  /** The commit's full hash. */
  commit: string;
  /** Default: none, for a commit no tag named. */
  tag?: string;
  /** The SHA-1 of the commit's tree, which the bundle's git objects hold. Default: none, for a bundle that carries none. */
  tree?: string;
  /**
   * Whether it's a commit only a workspace has, the user's change to the library, which only
   * the bundle's git objects hold. Default: false, for one of the repo's.
   */
  local?: true;
  /** For a local commit whose bundle carries its commits, the local branch it's on. */
  branch?: string;
  /**
   * For a local commit whose bundle carries its commits, the repo's commit they start on,
   * and its tree, which the bundle's git objects hold too.
   */
  base?: { commit: string; tree: string };
  /**
   * The library its `pyproject.toml` names, when this is the lock's one commit of it: the
   * dagboards' files name its bricks `<library>/<module.path>`, and the lock gives the commit.
   * Default: none, so they name them `<repo>@<commit>/<module.path>`.
   */
  library?: string;
}

/**
 * What a bundle's git objects carry of a pinned commit: its tree, and for a local commit
 * whose commits they carry, back to the repo's, its branch and base.
 */
export interface PackedCommit {
  tree: string;
  branch?: string;
  base?: { commit: string; tree: string };
}

/** `pin`, with what a bundle's git objects carry of its commit, by commit, or as it is when they carry none of it. */
export function packedPin<T extends PinnedCommit>(pin: T, packed: ReadonlyMap<string, PackedCommit>): T {
  const carried = packed.get(pin.commit);
  if (carried === undefined) return pin;
  const { tree, branch, base } = carried;
  return { ...pin, tree, ...(pin.local === true && branch !== undefined && base !== undefined && { branch, base }) };
}

/**
 * The lock's `commits`: the pins by repo, then commit, each with its tag, tree and library where it
 * has them. Throws a RepoLayoutError for a repo that isn't one on GitHub or GitLab, a commit or tree
 * that isn't a full hash, an empty tag, a library that isn't a Python identifier, a commit pinned
 * twice, or a library named by two pins.
 */
export function pinnedCommitsJson(pins: readonly PinnedCommit[]): PinnedCommit[] {
  const sorted = [...pins].sort((a, b) => order(a.repo, b.repo) || order(a.commit, b.commit));
  const libraries = new Set<string>();
  sorted.forEach((pin, i) => {
    checkPin(pin, `the pin of ${pin.repo} at ${pin.commit}`);
    if (i > 0 && sorted[i - 1]!.repo === pin.repo && sorted[i - 1]!.commit === pin.commit) {
      throw new RepoLayoutError(`the lock pins ${pin.repo} at ${pin.commit} twice`);
    }
    if (pin.library !== undefined && libraries.has(pin.library)) {
      throw new RepoLayoutError(`the lock gives the library ${pin.library} two commits`);
    }
    if (pin.library !== undefined) libraries.add(pin.library);
  });
  return sorted.map(({ repo, commit, tag, tree, local, branch, base, library }) => ({
    repo, commit, ...(tag !== undefined && { tag }), ...(tree !== undefined && { tree }), ...(local === true && { local }),
    ...(branch !== undefined && { branch }), ...(base !== undefined && { base: { commit: base.commit, tree: base.tree } }),
    ...(library !== undefined && { library }),
  }));
}

/** The pins in a lock's `commits`, as pinnedCommitsJson writes them. Throws a RepoLayoutError for anything else. */
export function readPinnedCommits(value: unknown = []): PinnedCommit[] {
  if (!Array.isArray(value)) throw new RepoLayoutError('the lock\'s "commits" must be a list');
  const pins = value.map((entry: unknown, i): PinnedCommit => {
    if (!isPinShape(entry)) {
      throw new RepoLayoutError(`the lock's commits[${i}] must be {"repo", "commit", "tag"?, "tree"?, "local"?: true, "branch"?, "base"?: {"commit", "tree"}, "library"?}`);
    }
    return entry;
  });
  // pinnedCommitsJson checks each pin's values, and keeps only a pin's own fields
  return pinnedCommitsJson(pins);
}

// Whether a lock's entry has a pin's fields, each of its type: text, `local` only true, and
// `base` a commit and its tree. Other fields are allowed, and pinnedCommitsJson leaves them out
// and checks the values.
function isPinShape(entry: unknown): entry is PinnedCommit {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return false;
  const { repo, commit, tag, tree, local, branch, base, library } = entry as Record<string, unknown>;
  return typeof repo === 'string' && typeof commit === 'string' && [tag, tree, branch, library].every(isOptionalText)
    && (local === undefined || local === true) && (base === undefined || isBaseShape(base));
}

const isOptionalText = (value: unknown): boolean => value === undefined || typeof value === 'string';

function isBaseShape(base: unknown): boolean {
  if (typeof base !== 'object' || base === null) return false;
  const { commit, tree } = base as Record<string, unknown>;
  return typeof commit === 'string' && typeof tree === 'string';
}

function checkPin({ repo, commit, tag, tree, local, branch, base, library }: PinnedCommit, where: string): void {
  if (!isPublishedNamespace(repo)) throw new RepoLayoutError(`${where}: ${JSON.stringify(repo)} isn't a repo on GitHub or GitLab, in lower case`);
  if (!isCommit(commit)) throw new RepoLayoutError(`${where}: ${JSON.stringify(commit)} isn't a commit's full hash`);
  if (tree !== undefined && !isCommit(tree)) throw new RepoLayoutError(`${where}: ${JSON.stringify(tree)} isn't a tree's full hash`);
  if (tag !== undefined && tag.trim() === '') throw new RepoLayoutError(`${where}: its tag is empty`);
  if ((branch !== undefined || base !== undefined) && local !== true) throw new RepoLayoutError(`${where}: only a local commit has a branch and a base`);
  if (branch !== undefined && branch.trim() === '') throw new RepoLayoutError(`${where}: its branch is empty`);
  if (base !== undefined && (!isCommit(base.commit) || !isCommit(base.tree))) throw new RepoLayoutError(`${where}: its base isn't a commit's and a tree's full hashes`);
  if (library !== undefined && !LIBRARY_NAME.test(library)) throw new RepoLayoutError(`${where}: ${JSON.stringify(library)} can't name a library: it must be a Python identifier`);
}

/** A library's name, as `[tool.bricks]` gives it: a Python identifier. */
const LIBRARY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/**
 * The pins, each with the library its dagboards name it by when it's that library's one commit in
 * the lock, and without one otherwise. A library keeps the commit the previous lock gave it
 * while the pins still have that commit, so the files written with that lock read the same, and
 * otherwise takes its one pinned commit. A library the pins have at several commits, from one repo
 * or a fork's, and one named as `taken` names another, gets none, so its dagboards name its bricks
 * `<repo>@<commit>/<module.path>`, as before.
 * @param pins the pins, which may carry a library from an earlier lock
 * @param names the library each pin's commit is, as its `pyproject.toml` names it, by `<repo>@<commit>`, where it's known
 * @param options.previous the pins of the lock the folder's files were written with. Default: none, for files all written now
 * @param options.taken the names the files give other libraries, such as the app's and the workspace's own
 */
export function withLibraries<T extends PinnedCommit>(
  pins: readonly T[], names: ReadonlyMap<string, string>, { previous = [], taken = [] }: { previous?: readonly PinnedCommit[]; taken?: Iterable<string> } = {},
): T[] {
  const unavailable = new Set(taken);
  const chosen = previousChoices(previous, pins, unavailable);
  addOnlyCommits(chosen, pins, names, unavailable);
  const libraryOf = new Map([...chosen].map(([name, pin]) => [pin, name]));
  return pins.map((given) => {
    const pin: T = { ...given };
    delete pin.library;
    const library = libraryOf.get(pinKey(pin));
    return library === undefined ? pin : { ...pin, library };
  });
}

// A pin's commit as `<repo>@<commit>`, which withLibraries' names are keyed by
const pinKey = ({ repo, commit }: PinnedCommit): string => `${repo}@${commit}`;

// The commit, by pinKey, that each library keeps from the previous lock: one the pins still have,
// for a library whose name isn't taken, where no library before it in that lock has the commit
function previousChoices(previous: readonly PinnedCommit[], pins: readonly PinnedCommit[], unavailable: ReadonlySet<string>): Map<string, string> {
  const chosen = new Map<string, string>();
  for (const pin of previous) {
    if (pin.library !== undefined && !unavailable.has(pin.library) && !chosen.has(pin.library) && ![...chosen.values()].includes(pinKey(pin))
      && pins.some((other) => pinKey(other) === pinKey(pin))) {
      chosen.set(pin.library, pinKey(pin));
    }
  }
  return chosen;
}

// Adds to `chosen` each library that `names` gives one, and only one, of the pins' commits, where
// the library has no commit yet, its name is a Python identifier that isn't taken, and that
// commit isn't another library's
function addOnlyCommits(chosen: Map<string, string>, pins: readonly PinnedCommit[], names: ReadonlyMap<string, string>, unavailable: ReadonlySet<string>): void {
  const byName = new Map<string, string[]>();
  for (const pin of pins) {
    const name = names.get(pinKey(pin));
    if (name !== undefined && LIBRARY_NAME.test(name) && !unavailable.has(name)) byName.set(name, [...(byName.get(name) ?? []), pinKey(pin)]);
  }
  for (const [name, keys] of byName) {
    if (!chosen.has(name) && keys.length === 1 && ![...chosen.values()].includes(keys[0]!)) chosen.set(name, keys[0]!);
  }
}

/** Code-unit order, as the lock sorts its other lists. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
