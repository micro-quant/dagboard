// How an edition's brick ids and a file's references map to each other: a library's bricks under
// a prefix, the dagboard's own source's by their module path, the default library's by package,
// and git libraries' at a pinned commit or at the commit the workspace's lock gives them.
import { gitReference, isCommit, isPublishedNamespace, publishedReference, storedLibraryPrefix } from '../sources.ts';
import { gitReferenceText, isRelativeReference, libraryReference, WORKSPACE_LIBRARY } from './references.ts';

/** How an edition's brick ids and a file's references map to each other. */
export interface BrickIds {
  /**
   * The file's reference for a brick id: the module path alone for a brick of the dagboard's own
   * source, `<library>/<module.path>` for a library's brick, a git library's at its lock's commit
   * too (lockedBrickIds), `<repo>@<commit>/<module.path>` for a git library's at another commit
   * (gitBrickIds), otherwise the id itself.
   */
  reference(id: string): string;
  /**
   * The brick id for a reference, or undefined when it names a library the edition doesn't have,
   * a git library's commit it doesn't have, or a published source's brick at a version that isn't
   * a commit. A full id is itself.
   */
  id(reference: string): string | undefined;
}

/** The dagboard's own source, for its relative references. */
export interface OwnSource {
  /** Its bricks' ids, `<prefix>/<module.path>`, such as the single-user workspace's `_private`. */
  prefix: string;
  /**
   * Its library, as its `[tool.bricks]` names it: a reference `<library>/<module.path>`, as files
   * written before relative references name its bricks, is its brick too.
   */
  library?: string;
}

/**
 * Brick ids where each library's bricks are `<prefix>/<module.path>`, which a file names
 * `<library>/<module.path>`, and the dagboard's own source's, if it has one, which a file names
 * by their module path alone. Any other id is its own reference, as multi-user's
 * `<org>.<bucket>/<environment>/<module.path>` ids are.
 * @param prefixes each library's prefix, by the library's name: in the multi-user edition, the
 *   `<org>.<bucket>/<environment>` that runs it, such as `{examples: 'test.shared/examples'}`
 * @param own the dagboard's own source. Default: none, as in the multi-user edition, which keeps a
 *   reference with no `/` as a full id, as its older ids are, such as `test.akeo.utils.ticker_splitter`.
 */
export function libraryBrickIds(prefixes: Readonly<Record<string, string>>, own?: OwnSource): BrickIds {
  for (const [library, prefix] of Object.entries(prefixes)) {
    if (!/^[^/.]+$/u.test(library)) throw new Error(`${JSON.stringify(library)} can't name a library: it has a / or a .`);
    checkPrefix(prefix);
  }
  if (own !== undefined) checkPrefix(own.prefix);
  const byPrefix = longestFirst(prefixes);
  return {
    reference(id) {
      const relative = own === undefined ? undefined : pathUnder(id, own.prefix);
      if (relative !== undefined) return relative;
      for (const [library, prefix] of byPrefix) {
        const path = pathUnder(id, prefix);
        if (path !== undefined) return `${library}/${path}`;
      }
      return id;
    },
    id(ref) {
      if (isRelativeReference(ref)) return own === undefined ? ref : `${own.prefix}/${ref}`;
      if (publishedReference(ref) !== undefined) return undefined;
      const named = libraryReference(ref);
      if (named === undefined) return ref;
      if (own?.library !== undefined && named.library === own.library) return `${own.prefix}/${named.path}`;
      return Object.hasOwn(prefixes, named.library) ? `${prefixes[named.library]}/${named.path}` : undefined;
    },
  };
}

/**
 * The single-user app's brick ids: a library's bricks are `_root.lib/<library>/<module.path>`,
 * and the workspace's own `_private/<name>`, which a file names by their module path alone, as
 * bricks of the dagboard's own source. A file written before relative references names
 * them as bricks of the workspace's library, and still reads.
 * @param libraries the libraries the app has
 * @param workspace the workspace's library
 */
export function singleUserBrickIds(libraries: Iterable<string>, workspace = WORKSPACE_LIBRARY): BrickIds {
  const prefixes: Record<string, string> = {};
  for (const library of libraries) prefixes[library] = storedLibraryPrefix(library);
  return libraryBrickIds(prefixes, { prefix: '_private', library: workspace });
}

/**
 * Brick ids for the dagboards of a source whose root holds the packages of several libraries, as
 * the default library's does: they name its bricks by their module path from that root,
 * `<package>.<module.path>`, a relative reference whose first part is the package of the library
 * whose brick is `<prefix>/<module.path>`. Any other reference names no brick of the source, and
 * resolves to nothing.
 * @param prefixes each library's prefix, by its package's name, such as `{examples: '_root.lib/examples'}`
 */
export function packagesBrickIds(prefixes: Readonly<Record<string, string>>): BrickIds {
  for (const [name, prefix] of Object.entries(prefixes)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) throw new Error(`${JSON.stringify(name)} can't name a package`);
    checkPrefix(prefix);
  }
  const byPrefix = longestFirst(prefixes);
  return {
    reference(id) {
      for (const [name, prefix] of byPrefix) {
        const path = pathUnder(id, prefix);
        if (path !== undefined) return `${name}.${path}`;
      }
      return id;
    },
    id(ref) {
      const dot = ref.indexOf('.');
      const [name, path] = [ref.slice(0, dot), ref.slice(dot + 1)];
      return isRelativeReference(ref) && dot > 0 && path !== '' && Object.hasOwn(prefixes, name) ? `${prefixes[name]}/${path}` : undefined;
    },
  };
}

/**
 * The single-user app's brick ids for the default library's own dagboards, its samples:
 * the library's root holds each library's package, named as the library is, so they name the
 * brick `_root.lib/<library>/<module.path>` as `<library>.<module.path>`.
 * @param libraries the default library's libraries, such as brickutils and examples
 */
export function defaultLibraryBrickIds(libraries: Iterable<string>): BrickIds {
  const prefixes: Record<string, string> = {};
  for (const library of libraries) prefixes[library] = storedLibraryPrefix(library);
  return packagesBrickIds(prefixes);
}

/**
 * Brick ids where the bricks of git libraries, each at the commit it's pinned to, are
 * `<namespace>/<module.path>`, which a file names `<namespace>@<commit>/<module.path>`, and
 * any other brick's are as `ids` has them. A namespace is the repo's canonical URI, `<host>/<path>`
 * in lower case, as single-user's git sources have it (publishedNamespace). A
 * reference to another commit of a repo, or to a repo the edition doesn't have, resolves to nothing.
 * Throws when a namespace isn't a repo's on GitHub or GitLab in lower case, or a commit isn't a full hash.
 * @param ids the edition's other brick ids, such as singleUserBrickIds'
 * @param commits each git library's commit, by its namespace, such as `{'github.com/acme/rates': '<sha>'}`
 */
export function gitBrickIds(ids: BrickIds, commits: Readonly<Record<string, string>>): BrickIds {
  for (const [namespace, commit] of Object.entries(commits)) {
    if (!isPublishedNamespace(namespace)) throw new Error(`${JSON.stringify(namespace)} isn't a repo's on GitHub or GitLab, in lower case`);
    if (!isCommit(commit)) throw new Error(`${JSON.stringify(commit)} isn't a commit's full hash`);
  }
  return {
    reference(id) {
      // A module path has no /, so no repo's bricks are under another repo's namespace
      for (const [namespace, commit] of Object.entries(commits)) {
        const path = pathUnder(id, namespace);
        if (path !== undefined) return gitReferenceText({ repo: namespace, commit, path });
      }
      return ids.reference(id);
    },
    id(ref) {
      const git = gitReference(ref);
      if (git === undefined) return ids.id(ref);
      // Both hosts read a repo's path in any case
      const namespace = git.repo.toLowerCase();
      return Object.hasOwn(commits, namespace) && commits[namespace] === git.commit ? `${namespace}/${git.path}` : undefined;
    },
  };
}

/**
 * Brick ids where a git library's bricks at the commit the workspace's lock gives that library are
 * `<library>/<module.path>` in a file, and `<repo>@<commit>/<module.path>` in the app, as
 * gitReference reads them. Any other brick's are as `ids` has them, so a git library's brick at
 * another commit keeps its pinned reference, and a file that names a brick so still reads.
 * @param ids the edition's other brick ids, such as singleUserBrickIds'
 * @param libraries the lock's commits, each with its library when it's that library's commit in
 *   the lock (repo-layout's PinnedCommit), such as `{repo: 'github.com/acme/rates', commit: '<sha>', library: 'rates'}`
 */
export function lockedBrickIds(ids: BrickIds, libraries: readonly { repo: string; commit: string; library?: string }[]): BrickIds {
  const byName = new Map(libraries.flatMap((pin) => (pin.library === undefined ? [] : [[pin.library, pin] as const])));
  return {
    reference(id) {
      const git = gitReference(id);
      // Both hosts read a repo's path in any case
      const pin = git && [...byName.values()].find(({ repo, commit }) => repo === git.repo.toLowerCase() && commit === git.commit);
      return pin === undefined ? ids.reference(id) : `${pin.library}/${git!.path}`;
    },
    id(ref) {
      const named = libraryReference(ref);
      const pin = named && byName.get(named.library);
      if (pin === undefined) return ids.id(ref);
      // A module path the reference can't pin names no brick
      const git = gitReference(`${pin.repo}@${pin.commit}/${named!.path}`);
      return git === undefined ? undefined : `${pin.repo}@${pin.commit}/${git.path}`;
    },
  };
}

function checkPrefix(prefix: string): void {
  if (prefix === '' || prefix.endsWith('/')) throw new Error(`${JSON.stringify(prefix)} isn't a brick id prefix`);
}

/** The prefixes' entries, the longest prefix first, so a library's bricks are never named by a shorter one. */
const longestFirst = (prefixes: Readonly<Record<string, string>>): [string, string][] =>
  Object.entries(prefixes).sort(([, a], [, b]) => b.length - a.length);

/** The module path of the brick `id` under `prefix`, `<prefix>/<module.path>`, if it's one. */
function pathUnder(id: string, prefix: string): string | undefined {
  const path = id.startsWith(`${prefix}/`) ? id.slice(prefix.length + 1) : '';
  return path !== '' && !path.includes('/') ? path : undefined;
}
