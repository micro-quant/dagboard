// What a source's files declare its libraries need of the managed environment, in either format,
// for Sources to check when the source is added: the newest environment release its libraries run
// on, the oldest Python and the oldest version of each package they run on, and the packages its
// Python library declares, which the workspace's own pyenv.json may be offered.
//
// Format 4 declares them in pyenv.json and renv.json, whose `release` is each library's minimum,
// and one environment release covers Python and R, so the newer of the two is the source's.
// Format 3 declares the release and the packages in pyproject.toml's [tool.bricks], and its
// `[project]` table's `requires-python` and `dependencies` give the floors. Those list packages
// for CPython too, which the environment may not hold, so only the environment's packages among
// them are checked.

import { newestEnvironmentRelease, PYENV_FILE, pyprojectEnvironment, RENV_FILE } from '@microquant/contracts/repo-layout';
import { PYPROJECT, type RepoLayout } from '../bundles/repo.ts';

/** What a source's Python library declares of the environment's versions, and the release its libraries need. */
export interface PythonDeclarations {
  /** The newest environment release its libraries run on, such as `py-2026.11`, and the file that declares it. Default: any release. */
  release?: { release: string; file: string };
  /** The file its Python library is declared in: pyenv.json, or format 3's pyproject.toml. */
  file: string;
  /** The oldest Python its bricks run on, such as `>=3.11`. Default: any. */
  python?: string;
  /** The oldest version of each package its bricks run on, by name, such as `{"pandas": ">=3.1"}`, or `*` for any. */
  floors: Record<string, string>;
  /** The packages its library declares, by name, each with its floor or `*`, as pyenv.json's `packages` holds them. */
  packages: Record<string, string>;
}

/**
 * What a source's files declare, from its layout, and in format 3 its pyproject.toml's text, where
 * the caller has it, for the `[project]` table's floors: without it, only the floors its layout
 * reads, those of `[tool.bricks]`'s packages.
 */
export function pythonDeclarations(layout: Pick<RepoLayout, 'format' | 'pyenv' | 'renv'>, pyproject?: string): PythonDeclarations {
  const { format, pyenv, renv } = layout;
  const packages = { ...(pyenv.packages ?? {}) };
  if (format === 4) {
    const releases = [[pyenv.release, PYENV_FILE], [renv?.release, RENV_FILE]].flatMap(([release, file]) => (release === undefined ? [] : [{ release, file: file! }]));
    const newest = newestEnvironmentRelease(releases.map(({ release }) => release));
    const release = releases.find((found) => found.release === newest);
    return { ...(release !== undefined && { release }), file: PYENV_FILE, ...(pyenv.python !== undefined && { python: pyenv.python }), floors: packages, packages };
  }
  let floors: Record<string, string> = {};
  if (pyproject !== undefined) {
    try {
      floors = pyprojectEnvironment(pyproject).floors;
    } catch {
      // The library's own read refuses a pyproject.toml it can't read
    }
  }
  return {
    ...(pyenv.release !== undefined && { release: { release: pyenv.release, file: PYPROJECT } }), file: PYPROJECT,
    ...(pyenv.python !== undefined && { python: pyenv.python }), floors: { ...floors, ...packages }, packages,
  };
}

/** What a format-3 source's pyproject.toml declares (pythonDeclarations), or undefined for one it can't read, which the library's own read refuses. */
export function pyprojectDeclarations(pyproject: string): PythonDeclarations | undefined {
  try {
    return pythonDeclarations({ format: 3, pyenv: pyprojectEnvironment(pyproject).pyenv }, pyproject);
  } catch {
    return undefined;
  }
}

/** What a workspace's files declare, from its layout in format 4, or else its pyproject.toml's text, where it has either. */
export const declarationsOf = ({ layout, pyproject }: { layout?: RepoLayout; pyproject?: string }): PythonDeclarations | undefined =>
  (layout !== undefined ? pythonDeclarations(layout, pyproject) : pyproject === undefined ? undefined : pyprojectDeclarations(pyproject));

/** The fields of a located source that its declarations give: the release its libraries require, and the declarations themselves. */
export const declaredFields = (declarations: PythonDeclarations | undefined, requires?: string): { requiresEnvironment?: string; declarations?: PythonDeclarations } => {
  const release = declarations?.release?.release ?? requires;
  return { ...(release !== undefined && { requiresEnvironment: release }), ...(declarations !== undefined && { declarations }) };
};
