// Bundle format 3, the workspace's repo layout: a brick library plus
// dagboards, as git keeps them, so a folder the workspace is kept in can be committed as it is,
// and an export is the same tree zipped. Format 3 names what format 2 named by stored ids, with
// `_root` and `_private` in them, by the refs people see: the runtimes, as
// `microquant/pyodide`, and the user's favourite dagboards, as `dagboard:<title>`. Reading takes
// both forms, in either format.
//
//   pyproject.toml                    [project], and [tool.bricks] with the workspace's library
//                                     name, `workspace` by default, and browser-exclude
//   <library>/<module/path>.py        each of the workspace's bricks, _private/<module.path>, its
//                                     code as it is. <library>/__init__.py, empty, marks the
//                                     package, as in each of its folders that holds bricks
//   dagboards/<title>.dgb             each dagboard, in @microquant/contracts/dgb's format, which
//                                     names the workspace's bricks by their module path, and a git
//                                     library's at the lock's commit of it <library>/<module.path>
//   dagboards/<title>.results.json    {"title", "dagResults"}: the last results of a dagboard
//                                     whose results are kept with it
//   data/<path>                       files kept as bytes, unchanged
//   .dagboard/lock.json               the format, the edition, the libraries the dagboards use with
//                                     their versions, the runtime lock, each runtime's id its ref,
//                                     each widget from npm by its reference there and
//                                     the SHA-256 of its files, and the git libraries' commits the
//                                     dagboards pin, with their tags, their trees where
//                                     the pack carries them, and the name of each library whose
//                                     one commit it is, and the release of the managed
//                                     Python environment the workspace runs on. A whole
//                                     workspace's export says it's a backup
//   .dagboard/git/pinned.pack         in an export and a repo to share, the git objects of those
//                                     commits, their trees and the files the app reads
//                                     (git-pack.ts), so the dagboards open offline, and after the
//                                     repo is gone
//   .dagboard/git/forks.pack          in a folder, drive, account or repo the workspace is kept in
//                                     whose git can't keep the user's own commits as refs beside
//                                     the branch (sources/git-fork-refs.ts), as where it refuses
//                                     them, or a folder on the device has no `.git` the app keeps:
//                                     the git objects of those commits alone, back to the repo's
//                                     commit each starts on. The repos' commits are fetched from
//                                     their repos, and kept in the browser
//   .dagboard/sources.json            where the dagboards imported from outside came from, as the
//                                     user trusted them (sources.ts), when there's one
//   widgets/<type>/widget.json        each widget, the workspace's own and those from
//                                     outside alike, as readable files: its manifest, and
//                                     the script and stylesheet it names beside it, in the folder
//                                     of its type, as a dagboard's file is named by its title. The
//                                     app packs them into the package it installs, its cache
//   .dagboard/settings/user.json      {"id", "userSettings"}, and appearance.json, as in format 1,
//                                     but each favourite a dagboard's ref
//   .dagboard/bricks/<module/path>.json
//                                     {"code", "metadata"}: each brick's metadata, as its runtime
//                                     read it from the code whose SHA-256 is `code`, its runtime's
//                                     id its ref
//   .dagboard/snapshots/<title>.json  the other dagboards' last results, which git ignores
//   .gitignore                        .dagboard/snapshots/ and conflicts/
//   README.md                         the library, the link that opens the repo in the app, and
//                                     what the folder holds
//
// An earlier export kept each outside widget package as its file, `.dagboard/widgets/<name>.tgz`,
// which its lock pins: such a repo still reads, with the packages it still has.
//
// Nothing else is written: files are listed from the tree, so there's no manifest. A dagboard's
// title is its id, and the title inside its file is the one that counts, as an id does in format 1:
// a file whose name isn't its title's is refused. The same contents give the same bytes, as format
// 1's do (files.ts). There's no IndexedDB or router here.
//
// The layout's parts are in `repo/`, each with the files it writes and reads: `paths.ts`, where
// each part is kept and what a path names; `library.ts`, the workspace's library and its
// pyproject.toml; `lock.ts`, the lock; `dagboards.ts`, the dagboards' files and their results;
// `bricks.ts`, the bricks' modules and metadata; `widgets.ts`, the widgets' folders;
// `settings.ts`, the settings files; `readme.ts`, the README and `.gitignore`; and `encoding.ts`,
// what they share. This module writes and reads a repo whole, and is the one the rest of the app
// imports the layout from.
//
// Reading takes format 4 too, the workspace format that follows this one, whose parts
// `repo/layout.ts` finds: settings.json in place of pyproject.toml and `.dagboard/settings/`, and the
// library's package in `logicbricks/python/<library>/` in place of `<library>/`, its bricks named
// by the same module paths, so with the same ids. The rest of its files are this format's. The
// app writes this format alone.

import type { DagResults } from '@microquant/contracts/shared/dag';
import type { FunctionMetadata } from '@microquant/contracts/shared/faasd';
import { compare, invalid } from './files.ts';
import { EDITION, type BundleData, type BundleDagboard, type BundleHeader, type BundleSettings } from './format.ts';
import { readSourcesFile, REPO_SOURCES, sourcesFile, type Sources } from './sources.ts';
import { ignored } from '../store/folder/handles.ts';
import { initPaths, isBrickFile, metadataFile, readMetadataFile, workspaceBrickName } from './repo/bricks.ts';
import { dgbFile, readDgbFile, readSnapshotFile, repoBrickIds, snapshotFile } from './repo/dagboards.ts';
import { decode } from './repo/encoding.ts';
import { isLibraryName, pyprojectText } from './repo/library.ts';
import { isFormat4, layoutOf, libraryFile, lockText, MARKER_FILES } from './repo/layout.ts';
import { lockedWidget, lockFile, readLock, type RepoLock } from './repo/lock.ts';
import {
  brickOfPath, brickPath, checkDataPath, DAGBOARDS, DATA, DGB, dgbPath, GITIGNORE, LOCK, metadataPath, PINNED_PACK, PYPROJECT, README, REPO_APPEARANCE,
  REPO_USER_SETTINGS, repoDataPath, RESULTS, SNAPSHOTS,
} from './repo/paths.ts';
import { gitignoreText, readmeText } from './repo/readme.ts';
import { readSettingFile, remoteOf, settingFile, settingsOfFormat4 } from './repo/settings.ts';
import { ownWidgetFiles, readRepoWidgets, type RepoReadWidget, type RepoWidget } from './repo/widgets.ts';

export { initPaths, isBrickFile, metadataFile, readMetadataFile, workspaceBrickName } from './repo/bricks.ts';
export { dgbFile, readDgbFile, readSnapshotFile, repoBrickIds, snapshotFile } from './repo/dagboards.ts';
export { decode } from './repo/encoding.ts';
export { isLibraryName, LIBRARY_STYLE, libraryOf, pyprojectText, readPyproject, withLibraryName, WORKSPACE_LIBRARY } from './repo/library.ts';
export {
  format4Unwritten, isFormat4, LAYOUT_PATHS, layoutOf, layoutTexts, libraryFile, lockText, MARKER_FILES, repoLayout, type RepoLayout,
} from './repo/layout.ts';
export { lockedWidget, lockFile, peekRepo, READ_FORMAT, readLock, refOf, REPO_FORMAT, type LockedWidget, type RepoLock } from './repo/lock.ts';
export {
  brickOfPath, brickPath, dgbPath, FORKS_PACK, GITIGNORE, INIT, LOCK, metadataBrick, metadataPath, modulePath, ownedPath, PINNED_PACK, PYPROJECT, README,
  REPO_APPEARANCE, REPO_USER_SETTINGS, repoSnapshotPath, resultsPath, titleFileName, titleOf,
} from './repo/paths.ts';
export { earlierReadmeTexts, gitignoreText, IGNORED, readmeText, type ReadmeContents } from './repo/readme.ts';
export {
  committedResults, readSettingFile, remoteOf, SETTINGS_ID, settingFile, settingsOfFormat4, sharedSettings, sharesNothing, withDeviceSettings,
} from './repo/settings.ts';
export { ownWidgetFiles, ownWidgetFolder, readOwnWidget, repoWidgetName, type RepoWidget } from './repo/widgets.ts';

/** A dagboard, with whether its last results are kept with it, in `dagboards/<title>.results.json`. */
interface RepoDagboard extends BundleDagboard {
  results?: boolean;
}

/** One of the workspace's bricks, `_private/<module.path>`, with its code, and its metadata unless it hasn't been read. */
interface RepoBrick {
  id: string;
  code: string;
  metadata?: FunctionMetadata;
}

/** What a repo is written from. */
export interface RepoContents {
  /** The edition that writes it. Default: single-user. */
  edition?: string;
  /** Whether it's a backup of the whole workspace, which the lock says, so the app restores it as it is. Default: false. */
  backup?: boolean;
  /** The workspace's library, which names its package and its bricks in the dagboards' files. */
  library: string;
  /** The app's libraries, whose bricks the dagboards' files name `<library>/<module.path>` too. */
  appLibraries: readonly string[];
  lock: RepoLock;
  dagboards: RepoDagboard[];
  /** Each with its metadata, for `.dagboard/bricks/`. */
  bricks: RepoBrick[];
  data: BundleData[];
  settings?: BundleSettings;
  /** Where its dagboards from outside came from, in `.dagboard/sources.json` when there's one. Default: none. */
  sources?: Sources;
  /** The widgets it carries, the workspace's own and those from outside. Default: none. */
  widgets?: RepoWidget[];
  /** The git objects of the commits the lock pins with their trees, in PINNED_PACK. Default: none. */
  pack?: Uint8Array;
}

/**
 * A repo as read, with the library it names. Its bricks' metadata is there only where
 * `.dagboard/bricks/` has it for their code, and its sources only when its lock says it's a backup.
 */
export interface Repo extends BundleHeader {
  library: string;
  /** The folder of its library's package, with its `/`: `<library>/`, or format 4's `logicbricks/python/<library>/`. */
  folder: string;
  backup: boolean;
  lock: RepoLock;
  dagboards: RepoDagboard[];
  bricks: RepoBrick[];
  data: BundleData[];
  settings: BundleSettings;
  sources: Sources;
  /**
   * Its widgets, by name: each packed from its folder, with the reference the lock gives it when the
   * lock pins its files, and `own` for the workspace's own widget, and each package file an
   * earlier export kept, checked against its lock's pin. `path` is where the repo keeps it.
   */
  widgets: RepoReadWidget[];
  /** The git objects of the commits its lock pins with their trees, unchecked, when it has PINNED_PACK. */
  pack?: Uint8Array;
}

/**
 * The repo's files, by path. Throws INVALID_ARGUMENT for contents a reader would refuse: a library
 * name that isn't one, two dagboards or bricks with one id, or a brick no file can hold.
 */
export async function writeRepo({
  edition = EDITION, backup = false, library, appLibraries, lock, dagboards, bricks, data, settings = {}, sources = new Map(), widgets = [], pack,
}: RepoContents): Promise<Map<string, Uint8Array>> {
  if (!isLibraryName(library, appLibraries)) {
    throw invalid(`${JSON.stringify(library)} can't name the workspace's library: it must be a Python identifier, and none of the app's libraries`);
  }
  const ids = repoBrickIds(library, appLibraries, lock.commits);
  const files = new Map<string, Uint8Array>();
  const add = (path: string, bytes: Uint8Array, what: string) => {
    if (files.has(path)) {
      throw invalid(`the repo has two ${what}s at ${path}`);
    }
    files.set(path, bytes);
  };
  const text = (value: string) => new TextEncoder().encode(value);
  add(PYPROJECT, text(pyprojectText(library)), 'file');
  add(README, text(readmeText({ library, repo: remoteOf(settings.user?.userSettings) })), 'file');
  add(GITIGNORE, text(gitignoreText()), 'file');
  // The lock pins the packages from a source by their files, which their folders hold
  const pins = await Promise.all(widgets.flatMap(({ pkg, ref }) => (ref === undefined ? [] : [lockedWidget(pkg, ref)])));
  add(LOCK, lockFile({ ...lock, widgets: pins }, edition, backup), 'file');
  if (pack !== undefined) {
    add(PINNED_PACK, pack, 'file');
  }
  if (sources.size > 0) {
    add(REPO_SOURCES, sourcesFile(sources), 'file');
  }
  for (const { pkg } of widgets) {
    for (const [path, bytes] of ownWidgetFiles(pkg)) {
      add(path, bytes, 'widget file');
    }
  }
  for (const dagboard of dagboards) {
    add(dgbPath(dagboard.id), dgbFile(dagboard, ids), 'dagboard');
    if (dagboard.snapshot !== undefined) {
      const { path, bytes } = snapshotFile(dagboard.id, dagboard.snapshot, dagboard.results === true);
      add(path, bytes, 'snapshot');
    }
  }
  const names: string[] = [];
  for (const { id, code, metadata } of bricks) {
    const name = workspaceBrickName(id);
    names.push(name);
    add(brickPath(library, name), text(code), 'brick');
    if (metadata !== undefined) {
      add(metadataPath(name), await metadataFile(code, metadata), 'brick');
    }
  }
  initPaths(library, names).forEach((path) => add(path, new Uint8Array(), 'file'));
  if (settings.user !== undefined) {
    add(REPO_USER_SETTINGS, settingFile({ kind: 'user', ...settings.user }).bytes, 'setting');
  }
  if (settings.appearance !== undefined) {
    add(REPO_APPEARANCE, settingFile({ kind: 'appearance', ...settings.appearance }).bytes, 'setting');
  }
  for (const { path, bytes } of data) {
    checkDataPath(path);
    add(repoDataPath(path), bytes, 'data file');
  }
  return files;
}

/**
 * Whether these files, a tree whose top folder may hold them, are a repo rather than a format 1
 * bundle: they're in format 4 (isFormat4), or have a pyproject.toml and no manifest.json.
 */
export function isRepo(files: Map<string, Uint8Array>): boolean {
  return isFormat4(files.keys(), lockText(files.get(LOCK))) || (files.has(PYPROJECT) && !files.has('manifest.json'));
}

/** The files at a tree's top that say what it is: a repo's MARKER_FILES, and a format 1 bundle's manifest.json. */
const TOP_FILES = [...MARKER_FILES, 'manifest.json'];

/**
 * The files of a tree that a zip of its folder holds under one top folder, as archivers zip a
 * folder: the files from that folder, when the tree's root has none of a pyproject.toml, format
 * 4's settings.json, pyenv.json or renv.json, or a manifest.json, and that folder has one.
 * Otherwise the files as they are.
 */
export function fromTopFolder(files: Map<string, Uint8Array>): Map<string, Uint8Array> {
  if (TOP_FILES.some((file) => files.has(file))) {
    return files;
  }
  const tops = new Set([...files.keys()].filter((path) => !path.startsWith('__MACOSX/')).map((path) => path.split('/')[0]));
  const [top] = tops;
  if (tops.size !== 1 || !TOP_FILES.some((file) => files.has(`${top}/${file}`))) {
    return files;
  }
  return new Map([...files].filter(([path]) => path.startsWith(`${top}/`)).map(([path, bytes]) => [path.slice(top!.length + 1), bytes]));
}

/**
 * Reads a repo's files, in either format (repo/layout.ts): its library from pyproject.toml, or
 * format 4's settings.json, which every brick is a module of, and the
 * lock, dagboards, results, bricks with the metadata `.dagboard/bricks/` has for their code,
 * settings, from `.dagboard/settings/`, or format 4's settings.json, data files and, for a backup, its sources. Other files, such as the README, `conflicts/` or the package's modules
 * that aren't bricks (isBrickFile) and that `.dagboard/bricks/` doesn't describe, and the system's own files in data/ that the folder sync leaves alone (ignored), are left out. Throws
 * FAILED_PRECONDITION for a newer format than this one, and INVALID_ARGUMENT for a file it can't read.
 * @param appLibraries the app's libraries, whose bricks the dagboards' files name `<library>/<module.path>`
 * @param now the current date, for date pickers that use it
 */
export async function readRepo(files: Map<string, Uint8Array>, appLibraries: readonly string[], now?: Date): Promise<Repo> {
  const layout = layoutOf(files);
  const { library: { name: library }, folder } = layout;
  if (!isLibraryName(library, appLibraries)) {
    throw invalid(`${libraryFile(layout)} names the library ${JSON.stringify(library)}, which isn't a Python identifier, or is one of the app's libraries`);
  }
  const lockBytes = files.get(LOCK);
  const lock = lockBytes === undefined ? { format: layout.format, edition: '', backup: false, libraries: [], runtimes: [] } : readLock(lockBytes);
  // Only a backup's sources are the workspace's: another repo's are its author's
  const sourcesBytes = lock.backup ? files.get(REPO_SOURCES) : undefined;
  const sources = sourcesBytes === undefined ? new Map() : readSourcesFile(sourcesBytes);
  const ids = repoBrickIds(library, appLibraries, lock.commits);
  const dagboards = new Map<string, RepoDagboard>();
  const snapshots = new Map<string, { snapshot: DagResults; results: boolean }>();
  const bricks: RepoBrick[] = [];
  const settings: BundleSettings = layout.format === 4 && layout.settings !== undefined ? settingsOfFormat4(layout.settings) : {};
  const data: BundleData[] = [];
  for (const [path, bytes] of [...files].sort(([a], [b]) => compare(a, b))) {
    if (path.startsWith(DAGBOARDS) && path.endsWith(DGB)) {
      const { id, dagboard, searchMetadata } = readDgbFile(path, bytes, ids, now);
      dagboards.set(id, { id, dagboard, searchMetadata });
    } else if ((path.startsWith(DAGBOARDS) && path.endsWith(RESULTS)) || (path.startsWith(SNAPSHOTS) && path.endsWith('.json'))) {
      const { title, snapshot, results } = readSnapshotFile(path, bytes);
      // The results kept with a dagboard come before a snapshot git ignores
      if (results || !snapshots.get(title)?.results) {
        snapshots.set(title, { snapshot, results });
      }
    } else if (path.startsWith(folder) && brickOfPath(path.slice(folder.length)) !== undefined) {
      const code = decode(path, bytes);
      const name = brickOfPath(path.slice(folder.length))!;
      // A module `.dagboard/bricks/` describes is one of the app's bricks, even when bridge-core
      // wouldn't find it as one, such as `_helper`, which the app saves as a brick
      if (isBrickFile(path.slice(folder.length), code) || files.has(metadataPath(name))) {
        const metadata = await readMetadataFile(files.get(metadataPath(name)), code);
        bricks.push({ id: `_private/${name}`, code, ...(metadata !== undefined && { metadata }) });
      }
    } else if (layout.format === 3 && (path === REPO_USER_SETTINGS || path === REPO_APPEARANCE)) {
      const setting = readSettingFile(path, bytes);
      if (setting.kind === 'user') {
        settings.user = { id: setting.id, userSettings: setting.userSettings };
      } else {
        settings.appearance = { id: setting.id, appearance: setting.appearance };
      }
    } else if (path.startsWith(DATA)) {
      checkDataPath(path.slice(DATA.length));
      // The system's own files, such as macOS's .DS_Store or git's .gitkeep, which the folder sync leaves alone too
      if (!path.split('/').some(ignored)) {
        data.push({ path: path.slice(DATA.length), bytes });
      }
    }
  }
  for (const [title, { snapshot, results }] of snapshots) {
    const dagboard = dagboards.get(title);
    if (dagboard !== undefined) {
      dagboard.snapshot = snapshot;
      dagboard.results = results;
    }
  }
  const widgets = await readRepoWidgets(files, lock.widgets ?? []);
  return {
    formatVersion: lock.format, edition: lock.edition, build: '', library, folder, backup: lock.backup,
    lock: {
      libraries: lock.libraries, runtimes: lock.runtimes, ...(lock.widgets !== undefined && { widgets: lock.widgets }), ...(lock.commits !== undefined && { commits: lock.commits }),
      ...(lock.environment !== undefined && { environment: lock.environment }),
    },
    dagboards: [...dagboards.values()].sort((a, b) => compare(a.id, b.id)), bricks, data, settings, sources, widgets,
    ...(files.has(PINNED_PACK) && { pack: files.get(PINNED_PACK)! }),
  };
}
