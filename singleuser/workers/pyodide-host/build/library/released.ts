// Reading what a source's release holds without building it: its libraries' folders, its Python
// and R libraries, and its samples. A release's repo in workspace format 4 is one folder, whose
// settings.json names its libraries, in logicbricks/python/<library>/ and logicbricks/r/<library>/,
// and gives their version, which describing a library needs.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import {
  detectFormat, libraryNames, PYENV_FILE, pythonLibraryFolder, readPyenv, readSettings, rLibraryFolder as format4RFolder, SETTINGS_FILE, type PythonEnvironment,
} from '@microquant/contracts/repo-layout';
import type { RLibrary } from '@microquant/r-bridge/library';
import { readDescription, readRLibrary } from '@microquant/r-bridge/read-library';
import { LANGUAGES, LIBRARY_RELEASE, type LibrarySource, type ReleaseSource } from './sources.ts';
import { SAMPLES_INDEX, unpackRelease } from './unpack.ts';

/** The libraries' root of `source`, unpacked first where it's a release's. */
function libraryRoot(source: LibrarySource): string {
  if (source.kind === 'release') unpackRelease(source);
  return source.root;
}

/**
 * The folders of the libraries of `language` in `root`, as release.py finds them: in the
 * language's folder, py/<name> or r/<name>, or in a folder of their own beside them that holds a
 * library in both languages, <name>/py and <name>/r, as userlibs/examples does with examples and
 * rexamples. By name.
 */
export function libraryFolders(root: string, language: keyof typeof LANGUAGES): string[] {
  const marker = LANGUAGES[language];
  const own = join(root, language);
  const found: [string, string][] = existsSync(own)
    ? readdirSync(own).filter((name) => existsSync(join(own, name, marker))).map((name) => [name, join(own, name)])
    : [];
  if (existsSync(root)) {
    for (const name of readdirSync(root)) {
      if (!(name in LANGUAGES) && existsSync(join(root, name, language, marker))) {
        found.push([name, join(root, name, language)]);
      }
      // A format-4 workspace's R library, which its settings.json names
      const r = language === 'r' && !(name in LANGUAGES) ? format4Workspace(join(root, name))?.r : undefined;
      if (r !== undefined && existsSync(join(root, name, format4RFolder(r), marker))) {
        found.push([name, join(root, name, format4RFolder(r).slice(0, -1))]);
      }
    }
  }
  return found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, folder]) => folder);
}

/** A workspace in format 4 in a folder of the release: its libraries' names, its version, and what its Python library declares. */
interface Format4Workspace {
  python: string;
  r?: string;
  version?: string;
  pyenv: PythonEnvironment;
}

/**
 * The format-4 workspace in `folder`, by the files only format 4 has at its top, or undefined for
 * a folder that isn't one. Throws for a settings.json or pyenv.json the format refuses.
 */
export function format4Workspace(folder: string): Format4Workspace | undefined {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return undefined;
  const top = readdirSync(folder).map((name) => (name === 'logicbricks' ? 'logicbricks/' : name));
  const detected = detectFormat(top);
  if (detected.format !== 4 || detected.by !== 'format 4 files') return undefined;
  const read = (file: string) => (existsSync(join(folder, file)) ? readFileSync(join(folder, file), 'utf8') : undefined);
  const settingsText = read(SETTINGS_FILE);
  const settings = settingsText === undefined ? undefined : readSettings(settingsText);
  const pyenvText = read(PYENV_FILE);
  return { ...libraryNames(settings), ...(settings?.version !== undefined && { version: settings.version }), pyenv: pyenvText === undefined ? { format: 4 } : readPyenv(pyenvText) };
}

/** A library the release holds, as its pyproject.toml names it, or its settings.json in format 4, and the folder of its sources. */
export interface ReleasedLibrary {
  /** What the app calls it, its [tool.bricks] name, such as examples, which its package is named too */
  name: string;
  /** Its distribution's name, such as microquant-examples: in format 4, which names none, its name */
  distribution: string;
  version: string;
  /** Its pyproject.toml, requirements.txt and modules, which its venv and its file are made from: in format 4, the workspace's folder */
  source: string;
  /** In format 4, what its pyenv.json declares, which format 3 declares in its pyproject.toml. */
  pyenv?: PythonEnvironment;
}

/** A string in pyproject.toml's [project] table, such as its name or version. */
export const projectValue = (text: string, key: string): string => tableValue(text, 'project', key);

/** A string in one of pyproject.toml's tables, such as [tool.bricks]' name. */
function tableValue(text: string, name: string, key: string): string {
  const table = new RegExp(`^\\[${name.replaceAll('.', '\\.')}\\][ \\t]*(?:#.*)?$`, 'm').exec(text);
  const rest = table ? text.slice(table.index + table[0].length) : '';
  const body = rest.slice(0, /^\[/m.exec(rest)?.index ?? rest.length);
  const value = new RegExp(`^${key}[ \\t]*=[ \\t]*"([^"\\n]*)"`, 'm').exec(body)?.[1];
  if (!value) {
    throw new Error(`pyproject.toml's [${name}] table has no ${key}`);
  }
  return value;
}

/**
 * The libraries the release holds, without building it: each folder with a pyproject.toml in the
 * tree, or in the unpacked archives, as release.py finds them (libraryFolders()), and then each
 * format-4 workspace's Python library, named by its settings.json, by folder. Throws for a
 * format-4 workspace whose settings.json gives no version, or that has no package of its library.
 */
export function releasedLibraries(source: LibrarySource = LIBRARY_RELEASE): ReleasedLibrary[] {
  const root = libraryRoot(source);
  const format3 = libraryFolders(root, 'py')
    .map((folder) => {
      const text = readFileSync(join(folder, 'pyproject.toml'), 'utf8');
      return { name: tableValue(text, 'tool.bricks', 'name'), distribution: projectValue(text, 'name'), version: projectValue(text, 'version'), source: folder };
    });
  const format4 = (existsSync(root) ? readdirSync(root).sort() : []).flatMap((name): ReleasedLibrary[] => {
    const folder = join(root, name);
    const workspace = name in LANGUAGES ? undefined : format4Workspace(folder);
    if (workspace === undefined || !existsSync(join(folder, pythonLibraryFolder(workspace.python)))) return [];
    if (workspace.version === undefined) {
      throw new Error(`${join(folder, SETTINGS_FILE)} gives no version, which its library ${workspace.python}'s release needs`);
    }
    return [{ name: workspace.python, distribution: workspace.python, version: workspace.version, source: folder, pyenv: workspace.pyenv }];
  });
  return [...format3, ...format4];
}

/**
 * The R libraries, each with its package's code and its bricks, by name, without building
 * the release, as the Node harness and the samples read them: each folder with a DESCRIPTION, in
 * the tree or in the unpacked archives. A repo's release script versions its R library with its
 * Python library, so it refuses an R library whose DESCRIPTION carries another version: in the
 * tree, than the libraries' one version, which userlibs/release/release.py gives them all; in a
 * release, than the Python library of its own archive, since each repo has its own version.
 */
export function releasedRLibraries(source: LibrarySource = LIBRARY_RELEASE): RLibrary[] {
  const libraries = libraryFolders(libraryRoot(source), 'r').map(readRLibrary)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (source.kind === 'release') {
    checkArchiveVersions(source);
    return libraries;
  }
  const versions = new Set(releasedLibraries(source).map(({ version }) => version));
  const other = libraries.filter(({ version }) => !versions.has(version));
  if (versions.size === 1 && other.length > 0) {
    const listed = other.map(({ name, version }) => `${name} ${version}`).join(', ');
    throw new Error(`The library's release is ${[...versions][0]}, but its R libraries carry ${listed}: run userlibs/release/release.py bump`);
  }
  return libraries;
}

/** Refuses an archive of `source` whose R library carries another version than its Python library. */
function checkArchiveVersions(source: ReleaseSource): void {
  for (const { archive, folder } of unpackRelease(source)) {
    const held = (language: keyof typeof LANGUAGES) => libraryFolders(source.root, language).filter((found) => found === folder || found.startsWith(`${folder}${sep}`));
    const python = held('py').map((found) => projectValue(readFileSync(join(found, LANGUAGES.py), 'utf8'), 'version'))[0] ?? format4Workspace(folder)?.version;
    if (python === undefined) continue;
    const other = held('r').map((found) => readDescription(readFileSync(join(found, LANGUAGES.r), 'utf8')))
      .filter(({ Version }) => Version !== python).map(({ Package, Version }) => `${Package ?? 'a package with no name'} ${Version ?? 'with no version'}`);
    if (other.length > 0) {
      throw new Error(`${archive.repo}'s release ${archive.ref} holds its Python library at ${python}, but its R libraries carry ${other.join(', ')}`);
    }
  }
}

/**
 * The folder of the release's samples, without building it: dagboards/, each a .dgb file, with
 * their index.json, and answers/, which release.py copies into the release as they are. In the
 * tree, the folder it copies them from; in a release, the unpacked folder of the one archive that
 * holds dagboards/index.json.
 */
export function releasedSamples(source: LibrarySource = LIBRARY_RELEASE): string {
  if (source.kind === 'tree') {
    return source.samples;
  }
  const held = unpackRelease(source).filter(({ samples }) => samples);
  if (held.length !== 1) {
    const names = held.map(({ archive }) => archive.name).join(' and ');
    throw new Error(held.length === 0 ? `No pinned release holds the samples' ${SAMPLES_INDEX}` : `The pinned releases of ${names} both hold the samples' ${SAMPLES_INDEX}`);
  }
  return held[0]!.folder;
}

/** The R libraries the release holds, without reading their code: each one's DESCRIPTION's Package and Version, by name. */
export function plannedRLibraries(source: LibrarySource = LIBRARY_RELEASE): { name: string; version: string }[] {
  return libraryFolders(libraryRoot(source), 'r')
    .map((folder) => {
      const { Package, Version } = readDescription(readFileSync(join(folder, 'DESCRIPTION'), 'utf8'));
      return { name: Package ?? basename(folder), version: Version ?? '' };
    });
}

/**
 * The folder of the release's R library `name`, its DESCRIPTION's Package, without building the
 * release, for what reads its files as they are, such as a test that packs them in an archive.
 */
export function rLibraryFolder(name: string, source: LibrarySource = LIBRARY_RELEASE): string {
  const folder = libraryFolders(libraryRoot(source), 'r')
    .find((found) => (readDescription(readFileSync(join(found, 'DESCRIPTION'), 'utf8')).Package ?? basename(found)) === name);
  if (folder === undefined) {
    throw new Error(`The library's release has no R library ${name}`);
  }
  return folder;
}
