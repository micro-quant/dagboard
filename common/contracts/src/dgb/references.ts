// A dagboard file's brick references: a library's `<library>/<module.path>`, a relative one, a
// module path alone, and a git library's brick pinned to a commit, `<repo>@<commit>/<module.path>`.
import { gitReference, type GitReference } from '../sources.ts';
import { DgbError } from './errors.ts';

/** The library a workspace's own bricks are in, unless the user names it otherwise. */
export const WORKSPACE_LIBRARY = 'workspace';

/**
 * A reference's library and module path, when it names a library's brick: `<library>/<module.path>`,
 * with one `/` and no `.` in the library's name. A reference with no `/` is relative
 * (isRelativeReference), and one to a published source is `<uri>@<version>/<module.path>`
 * (publishedReference), a git reference when its version is a commit (gitReference). Any other
 * reference is a brick's full id, kept as it is, such as the server's
 * `<org>.<bucket>/<environment>/<module.path>`.
 */
export function libraryReference(ref: string): { library: string; path: string } | undefined {
  const parts = ref.split('/');
  if (parts.length !== 2 || parts[0] === '' || parts[1] === '' || parts[0]!.includes('.')) return undefined;
  return { library: parts[0]!, path: parts[1]! };
}

/**
 * Whether a reference is relative: a module path alone, with no `/`, which names a brick of the
 * dagboard's own source, where the edition gives it one, as the single-user app does.
 */
export const isRelativeReference = (ref: string): boolean => ref !== '' && !ref.includes('/');

/**
 * The reference of a git library's brick pinned to a commit, `<repo>@<commit>/<path>`. Throws a
 * DgbError when the repo isn't one on GitHub or GitLab, the commit isn't a full hash, or the path
 * can't be a module path.
 */
export function gitReferenceText(git: GitReference): string {
  const ref = `${git.repo}@${git.commit}/${git.path}`;
  const read = gitReference(ref);
  if (read?.repo !== git.repo || read.commit !== git.commit || read.path !== git.path) {
    throw new DgbError('invalid', `${JSON.stringify(ref)} can't name a git library's brick: give a repo on GitHub or GitLab, a commit's full hash and a module path`);
  }
  return ref;
}
