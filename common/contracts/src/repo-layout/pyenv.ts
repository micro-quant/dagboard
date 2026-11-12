// A format-4 workspace's pyenv.json, what its Python library needs of the managed Python
// environment: its reader and JSON Schema, and the same declaration read from a format-3
// workspace's `pyproject.toml`, so that a reader of either format gets one shape.

import schemaJson from '../../schemas/pyenv.schema.json' with { type: 'json' };
import type { JsonSchema } from '../json-schema.ts';
import { PYENV_FILE, readFormatFile, WORKSPACE_FORMAT } from './format.ts';
import { bricksTableLibrary, type PyprojectLibrary } from './pyproject.ts';
import { tomlTable } from './toml.ts';

/** pyenv.json's JSON Schema (schemas/pyenv.schema.json). */
export const pyenvSchema: JsonSchema = schemaJson;

/** What a Python library needs of the managed environment, as pyenv.json holds it. Every key but `format` is optional. */
export interface PythonEnvironment {
  format: 4;
  /** The oldest environment release its bricks run on, such as `py-2026.10`. Default: any. */
  release?: string;
  /** The oldest Python its bricks run on, such as `>=3.11`. Default: any. */
  python?: string;
  /**
   * The environment's packages its bricks import, by PEP 503's normalized name, each with the
   * oldest version they need, `>=<version>`, or `*` for any. It may list base packages just for
   * their floors. Default: none beyond the base.
   */
  packages?: Record<string, string>;
  /** The module paths, each with what's under it, that a browser can't run. Default: none. */
  browserExclude?: string[];
}

/**
 * The declaration pyenv.json holds, as its object: keys this reader doesn't know stay in it, so a
 * rewrite of the object keeps them. Throws NewerFormatError for a newer format, and a
 * RepoLayoutError for a file the schema refuses.
 */
export const readPyenv = (content: string | Uint8Array): PythonEnvironment =>
  readFormatFile(PYENV_FILE, content, pyenvSchema) as unknown as PythonEnvironment;

/** What a format-3 workspace's `pyproject.toml` says of its Python library, in format 4's terms. */
export interface PyprojectEnvironment {
  /** The library, as readPyproject reads it, named by `[tool.bricks]`, or else by `[project]` when that's a Python identifier. */
  library: PyprojectLibrary;
  /**
   * The declaration pyenv.json would hold: `[tool.bricks]`'s `packages`, each with the floor
   * `[project]`'s `dependencies` give it or `*`, its `requires-environment` as `release` and its
   * `browser-exclude` as `browserExclude`, and `[project]`'s `requires-python` as `python` when
   * that's a floor of the form pyenv.json takes.
   */
  pyenv: PythonEnvironment;
  /**
   * The floor `[project]`'s `dependencies` give each package, by normalized name, such as
   * `{"numpy": ">=2.1.2"}`, for the checks of the environment's versions alone: they list
   * packages for CPython too, which the environment may not have, and the app loads only
   * `[tool.bricks]`'s. A dependency with an environment marker is left out, as it may not apply to
   * the browser.
   */
  floors: Record<string, string>;
}

/** A Python identifier, as a library's name is. */
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/u;
/** A floor as pyenv.json's values take it. */
const FLOOR = /^>=[0-9][0-9A-Za-z.+!-]*$/u;

/**
 * What a format-3 workspace's `pyproject.toml` says of its Python library, in format 4's terms.
 * Throws a RepoLayoutError as readPyproject does, for a file that names no library, whose
 * `[tool.bricks]` lists aren't lists, or whose environment release isn't one's name.
 */
export function pyprojectEnvironment(text: string): PyprojectEnvironment {
  const project = tomlTable(text, 'project');
  const projectName = project.get('name');
  const bricksName = tomlTable(text, 'tool.bricks').get('name');
  const name = typeof bricksName === 'string' && bricksName !== '' ? bricksName
    : typeof projectName === 'string' && IDENTIFIER.test(projectName) ? projectName : bricksName;
  const library = bricksTableLibrary(text, name);
  const floors = dependencyFloors(project.get('dependencies'));
  const python = pythonFloor(project.get('requires-python'));
  const pyenv: PythonEnvironment = {
    format: WORKSPACE_FORMAT,
    ...(library.requiresEnvironment !== undefined && { release: library.requiresEnvironment }),
    ...(python !== undefined && { python }),
    ...(library.packages.length > 0 && { packages: Object.fromEntries(library.packages.map((pkg) => [pkg, floors[pkg] ?? '*'])) }),
    ...(library.browserExclude.length > 0 && { browserExclude: library.browserExclude }),
  };
  return { library, pyenv, floors };
}

/** A package's name as PEP 503 normalizes it: lower case, with each run of `-`, `_` and `.` one `-`. */
export const normalizedPackageName = (name: string): string => name.toLowerCase().replace(/[-_.]+/gu, '-');

/**
 * The floors that PEP 508 requirements give their packages, by normalized name: a `>=`'s
 * version, or a `~=`'s, or a `==`'s without a wildcard, the oldest of those a requirement names.
 * A requirement with an environment marker, or with no such floor, gives none.
 */
export function dependencyFloors(dependencies: string | string[] | undefined): Record<string, string> {
  const floors: Record<string, string> = {};
  for (const requirement of Array.isArray(dependencies) ? dependencies : []) {
    if (requirement.includes(';')) continue;
    const match = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*(.*)$/u.exec(requirement);
    if (match === null) continue;
    const versions = match[2]!.split(',').flatMap((specifier) => {
      const [, operator, version] = /^\s*(>=|~=|==)\s*([^\s*]+)\s*$/u.exec(specifier) ?? [];
      return operator !== undefined && FLOOR.test(`>=${version}`) ? [version!] : [];
    });
    if (versions.length > 0) floors[normalizedPackageName(match[1]!)] = `>=${versions.sort(compareReleaseSegments)[0]}`;
  }
  return floors;
}

// Order by the leading release segments, 1.10 after 1.9, enough to pick the oldest of one
// requirement's floors
function compareReleaseSegments(a: string, b: string): number {
  const parts = (v: string) => (/^[0-9]+(?:\.[0-9]+)*/u.exec(v)?.[0] ?? '').split('.').map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// `requires-python` as pyenv.json's `python`: its `>=X.Y`, when it has one
function pythonFloor(requires: string | string[] | undefined): string | undefined {
  if (typeof requires !== 'string') return undefined;
  for (const specifier of requires.split(',')) {
    const [, version] = /^\s*>=\s*(\d+\.\d+)\s*$/u.exec(specifier) ?? [];
    if (version !== undefined) return `>=${version}`;
  }
  return undefined;
}
