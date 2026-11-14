// Which layout a brick library's folder has, for the libraries' runner (library.ts), and what it
// declares in it: format 3's pyproject.toml, with the library's package beside it, or a format-4
// workspace's pyenv.json, with the package in logicbricks/python/<library>/, named by
// settings.json's library.python. A folder is format 4 by what only format 4 has, a lock of
// format 4 or one of its files, as bridge_core.workspace's is_format4 tells it, so the runner and
// bridge-core read a folder alike.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  detectFormat, libraryNames, LOCK_FILE, LOGICBRICKS_FOLDER, NewerFormatError, PYENV_FILE, PYPROJECT, PYTHON_BRICKS_FOLDER, readPyenv, readSettings,
  RENV_FILE, SETTINGS_FILE, WORKSPACE_FORMAT, type PythonEnvironment,
} from '@microquant/contracts/repo-layout';

/** A library's folder, as the runner reads it. */
export type LibraryLayout =
  /** Format 3: its pyproject.toml's text. */
  | { format: 3; pyproject: string }
  /**
   * Format 4: its library's name, which is its package's, the folder that holds the package,
   * which goes on sys.path, and pyenv.json's declaration, `{format: 4}` without one.
   */
  | { format: 4; library: string; root: string; pyenv: PythonEnvironment };

const text = (path: string): string | undefined => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);

/**
 * The layout of the library in `folder`. Throws for a lock of a newer format, for a settings.json
 * or pyenv.json the format refuses, for a format-4 workspace without its library's package, and
 * for a format-3 folder without its pyproject.toml.
 */
export function libraryLayout(folder: string): LibraryLayout {
  return isFormat4(folder) ? format4Layout(folder) : format3Layout(folder);
}

/**
 * Whether `folder` is a format-4 workspace, by what only format 4 has: a lock of format 4, or one
 * of format 4's files at the top or anything in logicbricks/. Throws for a lock of a newer format.
 */
function isFormat4(folder: string): boolean {
  const top = [SETTINGS_FILE, PYENV_FILE, RENV_FILE, PYPROJECT].filter((file) => existsSync(join(folder, file)));
  const logicbricks = join(folder, LOGICBRICKS_FOLDER);
  const inLogicbricks = existsSync(logicbricks) && readdirSync(logicbricks).length > 0 ? [`${LOGICBRICKS_FOLDER}/`] : [];
  const lock = text(join(folder, LOCK_FILE));
  const detected = detectFormat([...top, ...inLogicbricks, ...(lock === undefined ? [] : [LOCK_FILE])], { ...(lock !== undefined && { lock }) });
  if (detected.format === 'newer') {
    throw new NewerFormatError(LOCK_FILE, detected.lockFormat, WORKSPACE_FORMAT);
  }
  return detected.format === 4 && (detected.by === 'lock' || detected.by === 'format 4 files');
}

/**
 * A format-4 workspace's library: its name, from settings.json, the folder that holds its package,
 * and pyenv.json's declaration. Throws when the library's package isn't there.
 */
function format4Layout(folder: string): Extract<LibraryLayout, { format: 4 }> {
  const settings = text(join(folder, SETTINGS_FILE));
  const library = libraryNames(settings === undefined ? undefined : readSettings(settings)).python;
  const root = join(folder, PYTHON_BRICKS_FOLDER);
  if (!existsSync(join(root, library, '__init__.py'))) {
    throw new Error(`${folder} has no Python library ${library}: ${PYTHON_BRICKS_FOLDER}/${library}/__init__.py isn't there`);
  }
  const pyenv = text(join(folder, PYENV_FILE));
  return { format: 4, library, root, pyenv: pyenv === undefined ? { format: WORKSPACE_FORMAT } : readPyenv(pyenv) };
}

/** A format-3 library: its pyproject.toml's text. Throws when there's none. */
function format3Layout(folder: string): Extract<LibraryLayout, { format: 3 }> {
  const pyproject = text(join(folder, PYPROJECT));
  if (pyproject === undefined) {
    throw new Error(`${folder} has neither a ${PYPROJECT} nor a format-4 workspace's ${SETTINGS_FILE}`);
  }
  return { format: 3, pyproject };
}

/**
 * The requirements pyenv.json's packages make, for micropip: each package with its floor, such
 * as `numpy>=2.1.2`, or its name alone for `*`.
 */
export const pyenvRequirements = (pyenv: PythonEnvironment): string[] =>
  Object.entries(pyenv.packages ?? {}).map(([name, floor]) => (floor === '*' ? name : `${name}${floor}`));
