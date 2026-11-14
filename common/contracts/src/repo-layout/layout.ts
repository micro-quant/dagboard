// Which format a folder's or repo's files are in, from their listing, and where a workspace in
// format 3 or 4 keeps each of its parts, in format 4's terms, so a reader of either format
// finds its settings, its declarations and its libraries' code the same way.
//
// Format 3 kept the Python library's package at the root, `<library>/`, named by
// `pyproject.toml`'s `[tool.bricks]`, which also declared what it needs, the settings in
// `.dagboard/settings/user.json` and `appearance.json`, and R libraries, which it only compared,
// in `r/` as one R package or in `r/<name>/`. Format 4 keeps them as format.ts lays out. Format 2 has
// format 3's layout, with stored ids in its files, so it reads as format 3 here.

import { DAGBOARDS_FOLDER, DGB_EXTENSION } from './paths.ts';
import {
  APP_FOLDER, DATABRICKS_FOLDER, LOCK_FILE, LOGICBRICKS_FOLDER, PYENV_FILE, PYTHON_BRICKS_FOLDER, pythonLibraryFolder, R_BRICKS_FOLDER, RENV_FILE,
  rLibraryFolder, SETTINGS_FILE, WIDGETS_FOLDER, WORKSPACE_FOLDERS, WORKSPACE_FORMAT,
} from './format.ts';
import { NewerFormatError, RepoLayoutError } from './errors.ts';
import { readPyenv, pyprojectEnvironment, type PythonEnvironment } from './pyenv.ts';
import { hasBricksTable, PYPROJECT, readPyproject, type PyprojectLibrary } from './pyproject.ts';
import { readRenv, type REnvironment } from './renv.ts';
import { libraryNames, readSettings, type WorkspaceSettings } from './settings.ts';

/** The files whose text detectFormat reads, where a listing has them: the lock and `pyproject.toml`. */
export const DETECTION_FILES: readonly string[] = [LOCK_FILE, PYPROJECT];

/** Format 3's settings files, which settings.json replaces. */
export const FORMAT3_SETTINGS_FILES: readonly string[] = [`${APP_FOLDER}/settings/user.json`, `${APP_FOLDER}/settings/appearance.json`];
/** Format 3's folder of R libraries: one R package, or one in each of its folders. */
export const FORMAT3_R_FOLDER = 'r';
const DESCRIPTION = 'DESCRIPTION';
/** An earlier bundle format's manifest, which a workspace's layout never has at its root. */
const BUNDLE_MANIFEST = 'manifest.json';
/** The oldest lock format, format 2, which has format 3's layout. */
const FIRST_LOCK_FORMAT = 2;

/** What told the format: the lock's `format`, a file only format 4 has, a `[tool.bricks]` table, a workspace's files, or nothing but files a repo of any kind has. */
export type FormatEvidence = 'lock' | 'format 4 files' | 'bricks table' | 'workspace files' | 'empty';

/**
 * A listing's format: 3 or 4, with what told it; `newer`, for a lock of a format above 4, which
 * a newer app wrote; or `none`, for files that aren't a workspace's: an earlier bundle, with a
 * `manifest.json` at its root, or other files with none of a workspace's.
 */
export type DetectedFormat =
  | { format: 3 | 4; by: FormatEvidence }
  | { format: 'newer'; lockFormat: number }
  | { format: 'none'; by: 'bundle' | 'other files' };

/**
 * The format a folder's or repo's files are in, from their paths, relative to its root, and the
 * texts of the DETECTION_FILES it has, in this order:
 * 1. the lock's `format`, where the lock's text is given and has one: 2 and 3 are format 3, and above 4 is `newer`;
 * 2. else settings.json, pyenv.json, renv.json or anything in `logicbricks/` is format 4;
 * 3. else a `manifest.json` at the root is an earlier bundle, `none`;
 * 4. else a `pyproject.toml` with a `[tool.bricks]` table is format 3;
 * 5. else a lock, a `.dgb` in `dagboards/` or a widget's `widget.json` is format 4, a workspace whose every file is optional;
 * 6. else a listing of nothing, or of only files any repo may have, such as hidden ones, a README or a licence, is format 4, an empty workspace;
 * 7. else it's `none`: the files are another kind of project's.
 *
 * So a tree with both format 3's and format 4's files is format 4, and its `pyproject.toml` is
 * just a file. A `pyproject.toml` listed without its text counts as one without the table, and a
 * lock without its text, or with no `format` it reads, as a workspace's file of either format.
 * Never throws: the readers of the files say what's wrong with them.
 */
export function detectFormat(paths: Iterable<string>, texts: { lock?: string; pyproject?: string } = {}): DetectedFormat {
  const listed = [...paths];
  const lockFormat = texts.lock === undefined ? undefined : formatOfLock(texts.lock);
  if (lockFormat !== undefined && lockFormat > WORKSPACE_FORMAT) return { format: 'newer', lockFormat };
  if (lockFormat !== undefined) return { format: lockFormat === WORKSPACE_FORMAT ? 4 : 3, by: 'lock' };
  if (listed.some((path) => [SETTINGS_FILE, PYENV_FILE, RENV_FILE].includes(path) || path.startsWith(`${LOGICBRICKS_FOLDER}/`))) {
    return { format: 4, by: 'format 4 files' };
  }
  if (listed.includes(BUNDLE_MANIFEST)) return { format: 'none', by: 'bundle' };
  if (listed.includes(PYPROJECT) && texts.pyproject !== undefined && hasBricksTable(texts.pyproject)) return { format: 3, by: 'bricks table' };
  if (listed.some((path) => path === LOCK_FILE || isDagboardFile(path) || isWidgetManifest(path))) return { format: 4, by: 'workspace files' };
  if (listed.every(anyRepoFile)) return { format: 4, by: 'empty' };
  return { format: 'none', by: 'other files' };
}

// The lock's format, when its text is JSON with a whole number from 2 there
function formatOfLock(text: string): number | undefined {
  try {
    const json: unknown = JSON.parse(text);
    const format = typeof json === 'object' && json !== null ? (json as Record<string, unknown>).format : undefined;
    return typeof format === 'number' && Number.isSafeInteger(format) && format >= FIRST_LOCK_FORMAT ? format : undefined;
  } catch {
    return undefined;
  }
}

// A dagboard's file, directly in dagboards/
const isDagboardFile = (path: string): boolean =>
  path.startsWith(`${DAGBOARDS_FOLDER}/`) && path.endsWith(DGB_EXTENSION) && !path.slice(DAGBOARDS_FOLDER.length + 1).includes('/');

// A widget's manifest, in widgets/<type>/
const isWidgetManifest = (path: string): boolean => {
  const [folder, type, file, ...rest] = path.split('/');
  return folder === WIDGETS_FOLDER && type !== undefined && type !== '' && file === 'widget.json' && rest.length === 0;
};

// A file any repo may have, which leaves a workspace empty: a hidden one, or one in a hidden
// folder, a system file, an archiver's folder, or a README, licence or the like at the root
function anyRepoFile(path: string): boolean {
  const parts = path.split('/');
  if (parts.some((part) => part.startsWith('.') || part.startsWith('~$') || /^(thumbs\.db|desktop\.ini)$/iu.test(part)) || parts[0] === '__MACOSX') {
    return true;
  }
  return parts.length === 1 && /^(readme|licen[cs]e|copying|notice|authors|contributing|changelog|code_of_conduct|security)([.-].*)?$/iu.test(path);
}

/** A file of a workspace's library, with the path format 4 keeps it at. */
export interface LayoutFile {
  /** Its path in the listing. */
  path: string;
  /** Its path in format 4, or undefined for a format-3 R library whose name the caller didn't give. */
  format4?: string;
}

/** One of a workspace's R libraries, an R package. */
export interface RLibraryLayout {
  /** Its name, when the layout gives it: format 4's settings, format 3's folder, or the caller's for format 3's `r/`. */
  name?: string;
  /** Its folder in the listing, with its `/`. */
  folder: string;
  /** Its DESCRIPTION's path, where the listing has it. */
  description?: string;
  /** Its files, each with its path in format 4. */
  files: LayoutFile[];
}

/** Where a workspace keeps each of its parts, in format 4's terms, whichever format it's in. */
export interface WorkspaceLayout {
  format: 3 | 4;
  /** The files that hold its settings, those the listing has: settings.json, or format 3's `.dagboard/settings/` files. */
  settings: string[];
  /** The file that declares what its Python library needs: pyenv.json, or format 3's `pyproject.toml`, where the listing has it. */
  pythonEnvironment?: string;
  /** The file that declares what its R library needs, renv.json, where the listing has it. Format 3's R libraries declare it in their DESCRIPTIONs. */
  rEnvironment?: string;
  /** The Python library's name and folder, with its `/`, and its files, each with its path in format 4. */
  python: { name: string; folder: string; files: LayoutFile[] };
  /** Its R libraries: format 4's one, in `logicbricks/r/<library>/`, or format 3's, `r/` as one package, or each `r/<name>/`. */
  r: RLibraryLayout[];
  /** The files of the folders both formats keep alike: `dagboards/`, `widgets/`, `data/` and `.dagboard/`, but format 3's settings. */
  workspace: string[];
  /** The files in `databricks/`, which the format reserves: kept, and otherwise ignored. */
  reserved: string[];
  /** Format 4's folders in `logicbricks/python/` and `logicbricks/r/` that aren't its libraries': kept, and otherwise ignored. */
  otherLibraries: string[];
  /** Every other file, which the format keeps and ignores, such as a README.md. */
  other: string[];
}

/**
 * Where a workspace in `format` keeps each of its parts, from its files' paths and its
 * libraries' names, in format 4's terms. Format 4 takes the names from settings.json
 * (libraryNames). Format 3 takes the Python library's from `pyproject.toml`, and an R library's
 * from its folder, `r/<name>/`, or for `r/` as one package, from `libraries.r`, its DESCRIPTION's
 * `Package`: without it, that library's files have no format-4 path.
 */
export function workspaceLayout(paths: Iterable<string>, format: 3 | 4, libraries: { python: string; r?: string }): WorkspaceLayout {
  const listed = [...paths].sort(order);
  const layout: WorkspaceLayout = {
    format, settings: [], python: { name: libraries.python, folder: '', files: [] }, r: [], workspace: [], reserved: [], otherLibraries: [], other: [],
  };
  const rLibraries = new RLibraryFiles();
  if (format === 4) placeFormat4(layout, listed, libraries, rLibraries);
  else placeFormat3(layout, listed, libraries, rLibraries);
  layout.r = rLibraries.layouts();
  return layout;
}

// The libraries' names that workspaceLayout takes
type LibraryNames = { python: string; r?: string };

// Places each of a format-4 listing's files: settings.json and the declarations, the libraries'
// files in their folders in logicbricks/, which settings.json names, the other folders there, and
// the rest
function placeFormat4(layout: WorkspaceLayout, listed: readonly string[], libraries: LibraryNames, rLibraries: RLibraryFiles): void {
  layout.python.folder = pythonLibraryFolder(libraries.python);
  const rFolder = libraries.r === undefined ? undefined : rLibraryFolder(libraries.r);
  for (const path of listed) {
    const otherLibrary = inLibraryFolder(path, PYTHON_BRICKS_FOLDER) ?? inLibraryFolder(path, R_BRICKS_FOLDER);
    if (path === SETTINGS_FILE) layout.settings.push(path);
    else if (path === PYENV_FILE) layout.pythonEnvironment = path;
    else if (path === RENV_FILE) layout.rEnvironment = path;
    else if (path.startsWith(layout.python.folder)) layout.python.files.push({ path, format4: path });
    else if (rFolder !== undefined && path.startsWith(rFolder)) rLibraries.add(path, rFolder, libraries.r, rFolder);
    else if (otherLibrary !== undefined) {
      if (!layout.otherLibraries.includes(otherLibrary)) layout.otherLibraries.push(otherLibrary);
    } else classifyShared(layout, path);
  }
}

// Places each of a format-3 listing's files: the settings files and pyproject.toml, the Python
// library's package at the root, `r/` as one R package or each `r/<name>/`, and the rest, each
// library's file with the path format 4 keeps it at
function placeFormat3(layout: WorkspaceLayout, listed: readonly string[], libraries: LibraryNames, rLibraries: RLibraryFiles): void {
  layout.python.folder = `${libraries.python}/`;
  const pythonFolder4 = pythonLibraryFolder(libraries.python);
  // `r/` is one R package when it has a DESCRIPTION itself, whose name the caller gives, if any
  const single = listed.includes(`${FORMAT3_R_FOLDER}/${DESCRIPTION}`);
  const singleFolder4 = libraries.r === undefined ? undefined : rLibraryFolder(libraries.r);
  for (const path of listed) {
    const rName = format3RLibrary(path, listed);
    if (FORMAT3_SETTINGS_FILES.includes(path)) layout.settings.push(path);
    else if (path === PYPROJECT) layout.pythonEnvironment = path;
    else if (path.startsWith(layout.python.folder)) layout.python.files.push({ path, format4: `${pythonFolder4}${path.slice(layout.python.folder.length)}` });
    else if (single && path.startsWith(`${FORMAT3_R_FOLDER}/`)) rLibraries.add(path, `${FORMAT3_R_FOLDER}/`, libraries.r, singleFolder4);
    else if (rName !== undefined) rLibraries.add(path, `${FORMAT3_R_FOLDER}/${rName}/`, rName, rLibraryFolder(rName));
    else classifyShared(layout, path);
  }
}

// The R libraries' files, by the library's folder in the listing, in the order their first files come
class RLibraryFiles {
  private readonly byFolder = new Map<string, RLibraryLayout>();

  // Adds a file of the R library in `folder`, which format 4 keeps in `format4Folder`, or
  // nowhere when it's undefined, for a library whose name the caller didn't give
  add(path: string, folder: string, name: string | undefined, format4Folder: string | undefined): void {
    let library = this.byFolder.get(folder);
    if (library === undefined) {
      library = { ...(name !== undefined && { name }), folder, files: [] };
      this.byFolder.set(folder, library);
    }
    library.files.push({ path, ...(format4Folder !== undefined && { format4: `${format4Folder}${path.slice(folder.length)}` }) });
    if (path === `${folder}${DESCRIPTION}`) library.description = path;
  }

  layouts(): RLibraryLayout[] {
    return [...this.byFolder.values()];
  }
}

// The folder in a format-4 libraries' folder that a path is in, with its `/`, or undefined
// for a path that isn't in one
function inLibraryFolder(path: string, folder: string): string | undefined {
  if (!path.startsWith(`${folder}/`)) return undefined;
  const [name, ...rest] = path.slice(folder.length + 1).split('/');
  return rest.length > 0 && name !== '' ? `${folder}/${name}/` : undefined;
}

// The name of format 3's R library `r/<name>/` that a path is in, where that folder has a DESCRIPTION
function format3RLibrary(path: string, listed: readonly string[]): string | undefined {
  const [folder, name, ...rest] = path.split('/');
  return folder === FORMAT3_R_FOLDER && name !== undefined && name !== '' && !name.startsWith('.') && rest.length > 0
    && listed.includes(`${FORMAT3_R_FOLDER}/${name}/${DESCRIPTION}`) ? name : undefined;
}

// A file that isn't a library's or a declaration: the workspace's folders', the reserved
// folder's, or another's
function classifyShared(layout: WorkspaceLayout, path: string): void {
  if (WORKSPACE_FOLDERS.some((folder) => path.startsWith(`${folder}/`))) layout.workspace.push(path);
  else if (path.startsWith(`${DATABRICKS_FOLDER}/`)) layout.reserved.push(path);
  else layout.other.push(path);
}

/** Code-unit order, so a layout's lists don't depend on the listing's. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The files whose texts readLayout reads, where a listing has them: the lock, `pyproject.toml`, settings.json, pyenv.json and renv.json. */
export const LAYOUT_FILES: readonly string[] = [LOCK_FILE, PYPROJECT, SETTINGS_FILE, PYENV_FILE, RENV_FILE];

/** The texts of a workspace's LAYOUT_FILES, those its listing has. */
export interface LayoutTexts {
  lock?: string;
  pyproject?: string;
  settings?: string;
  pyenv?: string;
  renv?: string;
}

/**
 * What a workspace's files say of it, whichever format it's in, so that a reader of either format
 * reads its library, its settings and its declarations the same way.
 */
export interface ReadLayout {
  format: 3 | 4;
  /** What told the format, as detectFormat says it. */
  by: FormatEvidence;
  /**
   * Its Python library as a format-3 `pyproject.toml`'s `[tool.bricks]` says it: in format 4, its
   * name from settings.json, and pyenv.json's `packages` by name, `browserExclude` and `release`.
   */
  library: PyprojectLibrary;
  /** Its libraries' names, by language, as libraryNames gives them: format 3 names no R library. */
  names: { python: string; r?: string };
  /** The folder of its Python library's package, with its `/`: `<library>/` in format 3, `logicbricks/python/<library>/` in format 4. */
  folder: string;
  /** What its Python library needs of the environment: pyenv.json's, or the same read from format 3's `pyproject.toml`. */
  pyenv: PythonEnvironment;
  /** What its R library needs of the environment, renv.json's, in format 4 where it has one. */
  renv?: REnvironment;
  /** Its settings.json, in format 4 where it has one. */
  settings?: WorkspaceSettings;
  /** The files that declare all this, those the listing has: settings.json, pyenv.json and renv.json, or format 3's `pyproject.toml`. */
  declarations: string[];
}

/**
 * What a workspace's files say of it, from their paths, relative to its root, and the texts of
 * the LAYOUT_FILES it has, in either format, as detectFormat tells it. Format 4 names its libraries
 * in settings.json, with their defaults (libraryNames), and declares what they need in pyenv.json
 * and renv.json, where it has them. Format 3 names its Python library in `pyproject.toml`'s
 * `[tool.bricks]`, as readPyproject reads it, which declares what it needs too.
 *
 * So the same workspace in either format gives the same library, and its bricks the same module
 * paths in its folder. Throws NewerFormatError for a lock of a newer format, and as readSettings,
 * readPyenv and readRenv do for format 4's files. Throws a RepoLayoutError for files that aren't a
 * workspace's, and for format 3 without a `pyproject.toml`, or with one that names no library.
 */
export function readLayout(paths: Iterable<string>, texts: LayoutTexts): ReadLayout {
  const listed = [...paths];
  const detected = detectFormat(listed, { ...(texts.lock !== undefined && { lock: texts.lock }), ...(texts.pyproject !== undefined && { pyproject: texts.pyproject }) });
  if (detected.format === 'newer') {
    throw new NewerFormatError(LOCK_FILE, detected.lockFormat, WORKSPACE_FORMAT);
  }
  if (detected.format === 'none') {
    throw new RepoLayoutError(detected.by === 'bundle'
      ? `the files are an earlier bundle's, with a manifest.json, not a workspace's`
      : `the files aren't a workspace's: they have no ${SETTINGS_FILE}, no ${PYPROJECT} with a [tool.bricks] table, no lock and no dagboard`);
  }
  const has = (path: string, text: string | undefined): text is string => text !== undefined && listed.includes(path);
  if (detected.format === 4) {
    const settings = has(SETTINGS_FILE, texts.settings) ? readSettings(texts.settings) : undefined;
    const pyenv: PythonEnvironment = has(PYENV_FILE, texts.pyenv) ? readPyenv(texts.pyenv) : { format: WORKSPACE_FORMAT };
    const renv = has(RENV_FILE, texts.renv) ? readRenv(texts.renv) : undefined;
    const names = libraryNames(settings);
    return {
      format: 4, by: detected.by, names, folder: pythonLibraryFolder(names.python), pyenv,
      library: {
        name: names.python, browserExclude: [...(pyenv.browserExclude ?? [])], packages: Object.keys(pyenv.packages ?? {}),
        ...(pyenv.release !== undefined && { requiresEnvironment: pyenv.release }),
      },
      ...(renv !== undefined && { renv }), ...(settings !== undefined && { settings }),
      declarations: [SETTINGS_FILE, PYENV_FILE, RENV_FILE].filter((path) => listed.includes(path)),
    };
  }
  if (!has(PYPROJECT, texts.pyproject)) {
    throw new RepoLayoutError(`the workspace has no ${PYPROJECT}, which names its library in [tool.bricks]`);
  }
  const library = readPyproject(texts.pyproject);
  return {
    format: 3, by: detected.by, library, names: { python: library.name }, folder: `${library.name}/`,
    pyenv: pyprojectEnvironment(texts.pyproject).pyenv, declarations: [PYPROJECT],
  };
}
