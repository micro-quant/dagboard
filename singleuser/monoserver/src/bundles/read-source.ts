// Reading a source from outside the app (item 3): a repo on GitHub or GitLab at a
// commit (git-hosts.ts), a folder the user picked, or a folder in a cloud drive the user signed in
// to, through the drive's API, as the folder's sync opens one, into a bundle of what the
// app reads of it, in the workspace's repo layout, for its untrusted preview and import:
//
//   pyproject.toml                    its library, whose package holds the bricks
//   <library>/**/*.py                 the package's modules
//   settings.json, pyenv.json, renv.json, logicbricks/python/<library>/**/*.py
//                                     the same in workspace format 4 (repo/layout.ts), which names
//                                     its library in settings.json
//   dagboards/*.dgb, *.results.json   the dagboards, and the results kept with them
//   dagboards/index.json              the sample dagboards it lists for the gallery
//   .dagboard/lock.json               the libraries and runtimes it uses
//   .dagboard/bricks/**/*.json        the bricks' metadata, which saves reading them in Pyodide
//   widgets/<type>/*                  each widget's widget.json, and the script and stylesheet it
//                                     names, as readable files, but not its src/
//   data/**                           data files, in path order, each while it fits
//
// up to SOURCE_LIMIT_BYTES and SOURCE_LIMIT_FILES. Nothing else is read, such as a repo's settings or
// the sources its author trusted, which are the author's workspace's, not the user's. A zip isn't a
// source, since its code can't be traced back to anywhere. Nothing is written: the bundle
// goes to Preview and Import.

import {
  isRef, originName, SOURCE_LIMIT_BYTES, SOURCE_LIMIT_FILES, type BundleOrigin, type HostedRepo, type SourceRead, type SourceRequest,
} from '@microquant/contracts/bundles';
import { hasBricksTable, LOCK_FILE, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DRIVE_NAMES, DRIVE_PROVIDERS, type DriveProvider } from '@microquant/contracts/storage';
import { notAWorkspaceInfo } from '../sources/workspace-files.ts';
import type { Drives } from '../store/drive/drives.ts';
import { findFile, listFiles, type FolderHandle } from '../store/folder/handles.ts';
import { compare, zip } from './files.ts';
import { readTree, type GitHostsOptions, type GitTree, type TreeFile } from './git-hosts.ts';
import { isFormat4, LAYOUT_PATHS, layoutTexts, LOCK, lockText, MARKER_FILES, PYPROJECT, repoLayout, type RepoLayout } from './repo.ts';

/**
 * What the app reads of a source's file at `path`, of the layout whose library's package is in
 * `folder`: code, which it always reads, data, while it fits, or nothing.
 */
export function sourcePart(path: string, { folder }: Pick<RepoLayout, 'folder'>): 'code' | 'data' | undefined {
  if (MARKER_FILES.includes(path) || path === LOCK || path === SAMPLES_INDEX || /^dagboards\/[^/]+\.(dgb|results\.json)$/.test(path) || /^\.dagboard\/bricks\/.+\.json$/.test(path)) {
    return 'code';
  }
  if ((path.startsWith(folder) && path.endsWith('.py')) || /^widgets\/[^/]+\/[^/]+$/.test(path)) {
    return 'code';
  }
  return /^data\/./.test(path) ? 'data' : undefined;
}

/** A source's files, which a host, a folder, or a drive gives. */
interface SourceTree {
  /** Its name, in what the app says of it. */
  name: string;
  /** The files that may hold what the app reads of a source whose library's package is in `folder`, with its `/`, with their sizes where known. */
  list(folder: string): Promise<TreeFile[]>;
  /** A file's bytes, unless it isn't there or has more than `limit`. */
  read(path: string, limit: number): Promise<Uint8Array | 'missing' | 'too large'>;
}

/** A source to read, as SourceRequest has it, with the folder as the monoserver reads it. */
type ReadRequest = Exclude<SourceRequest, { kind: 'folder' }> | { kind: 'folder'; folder: FolderHandle };

export interface SourceReaderOptions {
  /** The git hosts' fetch and API roots. Default: the global fetch, and the hosts' own APIs. */
  git?: GitHostsOptions;
  /** The cloud drives, with the tokens the window gave, where the app offers any. Default: none, so no source is read from a drive. */
  drives?: Drives;
}

/** Reads the sources the user adds or opens from a link, for the Bundles' ReadSource. */
export class SourceReader {
  private readonly git: GitHostsOptions;
  private readonly drives?: Drives;

  constructor({ git = {}, drives }: SourceReaderOptions = {}) {
    this.git = git;
    this.drives = drives;
  }

  /**
   * What the app reads of the source, as a bundle, with where it came from. Rejects with
   * FAILED_PRECONDITION for a source that isn't a repo of dagboards and bricks, or has a lock of a
   * newer format, INVALID_ARGUMENT for one whose pyproject.toml names no library, or whose format-4
   * files the format refuses, each with NOT_A_WORKSPACE where it has neither a pyproject.toml nor
   * format 4's files, or a pyproject.toml with no [tool.bricks] table, RESOURCE_EXHAUSTED for one whose code and
   * dagboards are too large, and as the git hosts do (readTree), or the drive does (readDrive).
   */
  async read(request: ReadRequest): Promise<SourceRead> {
    switch (request.kind) {
      case 'git': {
        const tree = await readTree(request.repo, request.ref, this.git);
        // A symbolic link reads as missing, as readSourceFiles leaves it out of the rest
        const files = new Set(tree.files.flatMap(({ path, link }) => (link === true ? [] : [path])));
        const origin: BundleOrigin = { kind: 'git', repo: request.repo, ref: tree.ref, commit: tree.commit };
        const read = await readFiles(origin, {
          name: `${originName(origin)} at ${tree.ref}`,
          list: async () => tree.files,
          read: async (path, limit) => (files.has(path) ? ((await tree.read(path, limit)) ?? 'too large') : 'missing'),
        });
        return request.since === undefined ? read : { ...read, commits: await commitsSince(tree, request.since) };
      }
      case 'folder':
        return readFiles({ kind: 'folder', name: request.folder.name }, folderTree(request.folder));
      case 'drive':
        return this.readDrive(request.drive, request.id);
    }
  }

  // A folder in a cloud drive, opened as the folder's sync opens one. Rejects with
  // FAILED_PRECONDITION where the app offers no drive or the item isn't a folder, UNAUTHENTICATED
  // until the window gives a token for the drive, and NOT_FOUND for a folder the app can't see, as
  // Google Drive's drive.file hides one until the user picks it
  private async readDrive(drive: DriveProvider, id: string): Promise<SourceRead> {
    if (this.drives === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, "This app doesn't read sources from cloud drives");
    }
    const item = await this.drives.api(drive).item(id);
    if (item.kind !== 'folder') {
      throw new RpcError(
        Code.FAILED_PRECONDITION, `${item.name} in ${DRIVE_NAMES[drive]} isn't a folder: a source is a folder that holds a workspace as the app writes it`,
      );
    }
    const folder = { drive, id, name: item.name };
    return readFiles({ kind: 'drive', ...folder }, folderTree(this.drives.open(folder)));
  }
}

/** The messages of the commits since `since`, or none when the host no longer has it, as after a force push. */
export async function commitsSince(tree: GitTree, since: string): Promise<string[]> {
  if (since === tree.commit) {
    return [];
  }
  try {
    return await tree.commitsSince(since);
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
      return [];
    }
    throw err;
  }
}

// The source's files that the app reads, as a bundle
async function readFiles(origin: BundleOrigin, tree: SourceTree): Promise<SourceRead> {
  const { files, skipped } = await readSourceFiles(tree);
  return { origin, bundle: zip(files), skipped };
}

/**
 * The source's files that the app reads, by path: all of its code and dagboards, or none when they
 * pass the limit, and each data file, in path order, while it fits, with the data files skipped.
 * Rejects as SourceReader.read() does.
 */
export async function readSourceFiles(tree: SourceTree): Promise<{ files: Map<string, Uint8Array>; skipped: string[] }> {
  const tooLarge = () => new RpcError(Code.RESOURCE_EXHAUSTED, `${tree.name}'s code and dagboards pass the ${megabytes(SOURCE_LIMIT_BYTES)} the app reads from a source`);
  // The files that say which format it's in and name its library, read first
  const markers = new Map<string, Uint8Array>();
  for (const path of LAYOUT_PATHS) {
    const bytes = await tree.read(path, SOURCE_LIMIT_BYTES);
    if (bytes === 'too large') {
      throw tooLarge();
    }
    if (bytes !== 'missing') {
      markers.set(path, bytes);
    }
  }
  const layout = sourceLayout(tree.name, markers);
  // A symbolic link is left out: its blob is the path it points to, which may be outside the repo,
  // and a host gives that path, not the file there. A tree's read() reads one as missing, so a
  // marker that's a link is none.
  const listed = (await tree.list(layout.folder.slice(0, -1)))
    .filter(({ path, link }) => !markers.has(path) && link !== true && sourcePart(path, layout) !== undefined)
    .sort((a, b) => compare(a.path, b.path));
  if (listed.length + markers.size > SOURCE_LIMIT_FILES) {
    throw new RpcError(Code.RESOURCE_EXHAUSTED, `${tree.name} has ${listed.length + markers.size} files the app would read, more than the ${SOURCE_LIMIT_FILES} it reads from a source`);
  }
  const files = new Map([...markers].sort(([a], [b]) => compare(a, b)));
  let left = SOURCE_LIMIT_BYTES - [...markers.values()].reduce((sum, bytes) => sum + bytes.length, 0);
  if (left < 0) {
    throw tooLarge();
  }
  const keep = (path: string, bytes: Uint8Array) => {
    left -= bytes.length;
    files.set(path, bytes);
  };

  const code = listed.filter(({ path }) => sourcePart(path, layout) === 'code');
  if (code.reduce((sum, { size = 0 }) => sum + size, 0) > left) {
    throw tooLarge();
  }
  await readEach(code, async ({ path }) => {
    const bytes = await tree.read(path, left);
    if (bytes === 'too large' || (bytes !== 'missing' && bytes.length > left)) {
      throw tooLarge();
    }
    if (bytes !== 'missing') {
      keep(path, bytes);
    }
  });

  // Data files whose sizes are known are picked before they're read, and the rest read one by one
  const skipped: string[] = [];
  const known: TreeFile[] = [];
  const unknown: TreeFile[] = [];
  let planned = left;
  for (const file of listed.filter(({ path }) => sourcePart(path, layout) === 'data')) {
    if (file.size === undefined) {
      unknown.push(file);
    } else if (file.size > planned) {
      skipped.push(file.path);
    } else {
      planned -= file.size;
      known.push(file);
    }
  }
  const readData = async ({ path }: TreeFile) => {
    const bytes = await tree.read(path, left);
    if (bytes === 'too large' || (bytes !== 'missing' && bytes.length > left)) {
      skipped.push(path);
    } else if (bytes !== 'missing') {
      keep(path, bytes);
    }
  };
  await readEach(known, readData);
  for (const file of unknown) {
    await readData(file);
  }
  return { files, skipped: skipped.sort(compare) };
}

/**
 * The layout a source's MARKER_FILES and lock say it has (repo/layout.ts): format 4's, or else
 * format 3's, which needs a pyproject.toml whose [tool.bricks] names its library. A lock of a newer
 * format says nothing here, and the source's import refuses it. Throws FAILED_PRECONDITION with
 * NOT_A_WORKSPACE for a source with none of those files, and INVALID_ARGUMENT, with
 * NOT_A_WORKSPACE where the pyproject.toml has no [tool.bricks] table, for files the format refuses.
 */
function sourceLayout(name: string, markers: Map<string, Uint8Array>): RepoLayout {
  const format4 = isFormat4(markers.keys(), lockText(markers.get(LOCK_FILE)));
  if (!format4 && !markers.has(PYPROJECT)) {
    throw new RpcError(
      Code.FAILED_PRECONDITION, `${name} has no ${PYPROJECT}, nor a workspace's settings.json, so it isn't a repo of dagboards and Logic Bricks as the app writes them`,
      [notAWorkspaceInfo(name)],
    );
  }
  // Format 3 reads as before format 4: its lock isn't read here
  const texts = layoutTexts((path) => (format4 || path !== LOCK_FILE ? markers.get(path) : undefined));
  try {
    return repoLayout(format4 ? markers.keys() : [...markers.keys()].filter((path) => path !== LOCK_FILE), texts);
  } catch (err) {
    // A plain Python project's pyproject.toml has no [tool.bricks] table, which a workspace's has
    throw err instanceof RpcError && !format4 && !hasBricksTable(texts.pyproject ?? '') ? new RpcError(err.code, err.message, [...err.details, notAWorkspaceInfo(name)]) : err;
  }
}

// Runs `task` on each file, a few at a time, as a browser's requests to one host go
async function readEach(files: TreeFile[], task: (file: TreeFile) => Promise<void>): Promise<void> {
  let next = 0;
  const reader = async () => {
    while (next < files.length) {
      await task(files[next++]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READERS, files.length) }, reader));
}

const READERS = 6;

const megabytes = (bytes: number): string => `${Math.round(bytes / (1024 * 1024))} MB`;

// A folder the user picked, read where the app looks: the package, in either format's folder, the
// dagboards, the lock, the bricks' metadata, the widgets and the data files, without walking the
// rest of it
function folderTree(folder: FolderHandle): SourceTree {
  return {
    name: folder.name,
    list: async (packageFolder) => {
      const found = (await Promise.all([
        listFiles(folder, packageFolder, true), listFiles(folder, 'dagboards'), listFiles(folder, '.dagboard/bricks', true), listFiles(folder, 'data', true),
        listFiles(folder, 'widgets', true).then((files) => files.filter(({ path }) => sourcePart(path, { folder: `${packageFolder}/` }) === 'code')),
      ])).flat();
      const lock = await findFile(folder, LOCK);
      const files = lock === undefined ? found : [...found, lock];
      const listed = await Promise.all(files.map(async ({ path, handle }) => ({ path, file: await handle.getFile() })));
      // A drive lists its own documents and shortcuts as files, with no bytes to read: they're left out, as the folder's sync leaves them
      return listed.filter(({ file }) => file.readable !== false).map(({ path, file }) => ({ path, size: file.size }));
    },
    read: async (path, limit) => {
      const found = await findFile(folder, path);
      if (found === undefined) {
        return 'missing';
      }
      const file = await found.handle.getFile();
      if (file.readable === false) {
        return 'missing';
      }
      return file.size > limit ? 'too large' : new Uint8Array(await file.arrayBuffer());
    },
  };
}

/** The ReadSource request in a call's body. Throws INVALID_ARGUMENT for one that isn't. */
export function sourceRequest(body: Record<string, unknown>): ReadRequest {
  switch (body.kind) {
    case 'git': {
      const repo = body.repo as Partial<HostedRepo> | null | undefined;
      if (typeof repo?.host !== 'string' || typeof repo.path !== 'string' || (repo.host !== 'github.com' && repo.host !== 'gitlab.com')
        || !/^[^/]+(\/[^/]+)+$/.test(repo.path)) {
        throw invalid('a git source names its repo, {host, path}, on github.com or gitlab.com');
      }
      if (body.ref !== undefined && body.ref !== null && (typeof body.ref !== 'string' || !isRef(body.ref))) {
        throw invalid(`${JSON.stringify(body.ref)} can't name a branch, tag or commit`);
      }
      if (body.since !== undefined && body.since !== null && (typeof body.since !== 'string' || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(body.since))) {
        throw invalid('since must be the full sha of the commit the user trusted');
      }
      return {
        kind: 'git', repo: { host: repo.host, path: repo.path }, ...(typeof body.ref === 'string' && { ref: body.ref }),
        ...(typeof body.since === 'string' && { since: body.since }),
      };
    }
    case 'folder': {
      const folder = body.folder as Partial<FolderHandle> | null | undefined;
      if (folder?.kind !== 'directory' || typeof folder.name !== 'string' || typeof folder.getDirectoryHandle !== 'function') {
        throw invalid('a folder source is the folder the user picked, a FileSystemDirectoryHandle');
      }
      return { kind: 'folder', folder: folder as FolderHandle };
    }
    case 'drive':
      if (!DRIVE_PROVIDERS.includes(body.drive as DriveProvider) || typeof body.id !== 'string' || body.id === '') {
        throw invalid('a drive source names its drive, google-drive, onedrive or dropbox, and the id of its folder there');
      }
      return { kind: 'drive', drive: body.drive as DriveProvider, id: body.id };
    case 'zip':
      throw invalid("a .zip isn't a source: dagboards and bricks open only from a repo on GitHub or GitLab, or from a folder");
    default:
      throw invalid('a source is a git repo, a folder or a folder in a cloud drive: kind must be "git", "folder" or "drive"');
  }
}

const invalid = (message: string): RpcError => new RpcError(Code.INVALID_ARGUMENT, message);
