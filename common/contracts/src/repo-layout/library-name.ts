// A new workspace's library name, from the name of the repo or folder it's kept in, so that two
// people's workspaces, which each may add as a source of the other's, don't both name their library
// `workspace`. The name is a Python package's: lower-case letters, digits and `_`, not starting
// with a digit, and not one of Python's keywords, which an import couldn't name.

/** The library's name before anyone named it: the name an older workspace still has, which a shared one is asked to change. */
export const UNNAMED_LIBRARY = 'workspace';

/** A new workspace's library where its place's name gives none, from the default name of a new workspace's folder, `dagboard.workspace`. */
export const NEW_WORKSPACE_LIBRARY = 'dagboard_workspace';

/** The most characters a library's name from a place has. */
const MAX_NAME = 64;

// Python's keywords (keyword.kwlist), which a package can't be called
const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
  'while', 'with', 'yield',
]);

/** Whether `name` can be a new library's name: a Python package's, in lower case, and no keyword. */
export const isPackageName = (name: string): boolean => /^[a-z_][a-z0-9_]*$/u.test(name) && !KEYWORDS.has(name);

/**
 * The library's name for a workspace kept in `place`: a repo's path, such as `ada/dagboards` or
 * `github.com/ada/dagboards`, which gives `ada_dagboards`, or a folder's name, such as
 * `dagboard.workspace`, which gives `dagboard_workspace`. Accents go, letters go to lower case, and
 * anything else that isn't a letter or a digit becomes `_`. GitHub's or GitLab's name and a final
 * `.git` are left out; a name that starts with a digit gets `lib_` before it, and a keyword `_` after it. A
 * place whose name gives nothing, or gives `workspace`, gets `dagboard_workspace`.
 * @param taken names the library can't have, such as the app's libraries: the name gets `_2`, `_3`… after it.
 */
export function libraryNameFor(place: string, taken: Iterable<string> = []): string {
  const parts = place.trim().replace(/\.git$/iu, '').split('/').filter((part) => part !== '');
  // GitHub's or GitLab's name, as in github.com/ada/dagboards, says nothing of the repo
  if (parts.length > 2 && /^(www\.)?(github|gitlab)\.com$/iu.test(parts[0]!)) parts.shift();
  let base = parts.join('_')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, MAX_NAME - 8)
    .replace(/_+$/u, '');
  if (base === '' || base === UNNAMED_LIBRARY) base = NEW_WORKSPACE_LIBRARY;
  if (/^[0-9]/u.test(base)) base = `lib_${base}`;
  if (KEYWORDS.has(base)) base = `${base}_`;
  const used = new Set(taken);
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base}_${n}`;
    if (!used.has(name)) return name;
  }
}
