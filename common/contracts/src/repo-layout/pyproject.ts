// The workspace's `pyproject.toml`, whose `[tool.bricks]` table names the workspace's library: the
// file a new workspace gets, whether a file has the table, what the table says of the library,
// its name, the module paths a browser can't run, the optional packages its bricks import and the
// environment release they need, and the file with its library renamed.

import { isEnvironmentRelease } from './environment.ts';
import { RepoLayoutError } from './errors.ts';
import { keyValue, tableHeader, tomlTable, tomlValue } from './toml.ts';

/** The workspace's `pyproject.toml`, whose `[tool.bricks]` names its library. */
export const PYPROJECT = 'pyproject.toml';

/** The `pyproject.toml` of a workspace whose library is `library`. */
export function pyprojectText(library: string): string {
  return `[project]\nname = "${library}"\nversion = "0.1.0"\n\n[tool.bricks]\nname = "${library}"\nbrowser-exclude = []\n`;
}

/** What a `pyproject.toml` says of its library in `[tool.bricks]`. */
export interface PyprojectLibrary {
  /** The library's name, which its package is named too */
  name: string;
  /** Module paths that a browser can't run, each with what's under it, which the app leaves out */
  browserExclude: string[];
  /**
   * The managed Python environment's optional packages that its bricks import, by their names in
   * Pyodide's lock, such as `scipy` or `scikit-learn`: the app loads them when a dagboard
   * that uses the library opens, and refuses a brick's import of any other package beyond the base.
   */
  packages: string[];
  /**
   * The oldest release of the managed Python environment its bricks run on, such as `py-2026.10`:
   * a workspace on an older one is offered the update. Default: none, so any release.
   */
  requiresEnvironment?: string;
}

/**
 * Whether a `pyproject.toml` has a `[tool.bricks]` table, as a workspace's does and a plain
 * Python project's doesn't, whether or not the table names a library.
 */
export const hasBricksTable = (text: string): boolean => text.split(/\r?\n/).some((line) => tableHeader(line) === 'tool.bricks');

/**
 * The library a `pyproject.toml` names: `[tool.bricks]`'s `name`, with `browser-exclude`'s module
 * paths, the optional `packages` it declares and the environment release it `requires-environment`.
 * It reads the TOML the repo needs, tables and keys with strings and lists of strings, and skips
 * the rest. Throws a RepoLayoutError for one without a name, with a list that isn't one, or with a
 * release that isn't one's name.
 */
export const readPyproject = (text: string): PyprojectLibrary => bricksTableLibrary(text, tomlTable(text, 'tool.bricks').get('name'));

/**
 * The library a `pyproject.toml`'s `[tool.bricks]` declares, as readPyproject reads it, but named
 * `name`, which the caller picks. Throws as readPyproject does, and for a name that isn't a string.
 */
export function bricksTableLibrary(text: string, name: string | string[] | undefined): PyprojectLibrary {
  const bricks = tomlTable(text, 'tool.bricks');
  if (typeof name !== 'string' || name === '') {
    throw new RepoLayoutError(`${PYPROJECT} has no [tool.bricks] name`);
  }
  const exclude = bricks.get('browser-exclude') ?? [];
  if (!Array.isArray(exclude)) {
    throw new RepoLayoutError(`${PYPROJECT}: [tool.bricks] browser-exclude should list module paths`);
  }
  const packages = bricks.get('packages') ?? [];
  if (!Array.isArray(packages) || packages.some((pkg) => !PACKAGE_NAME.test(pkg))) {
    throw new RepoLayoutError(`${PYPROJECT}: [tool.bricks] packages should list packages by name, such as "scipy"`);
  }
  const requires = bricks.get('requires-environment');
  if (requires !== undefined && (typeof requires !== 'string' || !isEnvironmentRelease(requires))) {
    throw new RepoLayoutError(`${PYPROJECT}: [tool.bricks] requires-environment should name an environment release, such as "py-2026.10"`);
  }
  return { name, browserExclude: exclude, packages, ...(requires !== undefined && { requiresEnvironment: requires }) };
}

/** A package's name, as Pyodide's lock gives it: PEP 503's normalized form, such as `scikit-learn`. */
const PACKAGE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/**
 * A `pyproject.toml` with its library renamed: `[tool.bricks]`'s `name`, and `[project]`'s when it
 * was the library's too, each value replaced where it is, so the rest of the file stays as the user
 * left it. A `[tool.bricks]` without a name gets one under its header, and a file without the
 * table gets one at its end, so the file stays TOML with one `[tool.bricks]`.
 */
export function withLibraryName(text: string, library: string): string {
  let old: string | undefined;
  try {
    old = readPyproject(text).name;
  } catch {
    // None to follow in [project]
  }
  const lines = text.split('\n');
  let table = '';
  let renamed = false;
  // The line of the [tool.bricks] header, and whether the table has a name, read or not
  let bricksHeader: number | undefined;
  let bricksName = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const header = tableHeader(line);
    if (header !== undefined) {
      table = header;
      if (header === 'tool.bricks') bricksHeader ??= i;
      continue;
    }
    const entry = keyValue(line);
    bricksName ||= table === 'tool.bricks' && entry?.key === 'name';
    const { value, end } = entry?.key === 'name' ? tomlValue(entry.value) : { value: undefined, end: 0 };
    if (entry !== undefined && typeof value === 'string' && (table === 'tool.bricks' || (table === 'project' && value === old))) {
      lines[i] = `${line.slice(0, entry.at)}"${library}"${entry.value.slice(end)}`;
      renamed ||= table === 'tool.bricks';
    }
  }
  if (!renamed && bricksHeader !== undefined && !bricksName) {
    // A table without a name gets one under its header, since TOML refuses a second [tool.bricks]
    lines.splice(bricksHeader + 1, 0, `name = "${library}"${lines[bricksHeader]!.endsWith('\r') ? '\r' : ''}`);
    return lines.join('\n');
  }
  const renamedText = lines.join('\n');
  return renamed ? renamedText : `${renamedText}${renamedText === '' || renamedText.endsWith('\n') ? '' : '\n'}\n[tool.bricks]\nname = "${library}"\n`;
}
