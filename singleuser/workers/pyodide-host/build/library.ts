// The default library's release, which the tests serve as the default sources' repos, and the app
// and the site take their samples' picture from: each library's folder and version, and the
// samples. The app's assets hold none of it: the app reads the default sources from their repos.
// LIBRARY_RELEASE is the one place that says where the release comes from. It has two kinds:
// - `tree`: this commit's libraries and samples, in userlibs/;
// - `release`: the published releases of the libraries' repos that the app's default-sources.json
//   names, each by its tag and the SHA-256 of its source archive, source.zip, the repo's libraries
//   and samples in the repo's own layout. fetchDefaultSources() (npm run fetch:libraries) fetches
//   each archive from the release's public download URL, checks it against the pin and keeps it
//   in a cache at the repo's root, by its SHA-256, so npm ci keeps it and a build fetches it once.
//   Whatever reads the release then unpacks the archives from the cache, synchronously, into one
//   folder in the layout libraryFolders() reads, the first time it's read, so that the source
//   stays a plain value that a module can read as it loads.
// describeLibraries() gives each Python library's description, the file a library's repo keeps as
// .dagboard/libraries/<name>.json, written with bridge-core's describer in CPython, as the
// libraries' own release scripts write it, for a library whose folder doesn't keep one.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { BRIDGE_CORE_PATH, describeInCPython, parseRequirement, projectDependencies } from '@microquant/bridge-core-pyodide';
import { parseDefaultSources, type DefaultSourceEntry } from '@microquant/contracts/sources';
import type { RLibrary } from '@microquant/r-bridge/library';
import { readDescription, readRLibrary } from '@microquant/r-bridge/read-library';
import { defaultPython } from './python.ts';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url)).replace(/\/$/, '');

/** This package's folder. */
const PACKAGE = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

/** Each language's folder in the libraries' root, and the file that makes a folder a library of it. */
const LANGUAGES = { py: 'pyproject.toml', r: 'DESCRIPTION' } as const;

/** The app's default-sources.json, whose entries pin the releases of the libraries' repos. */
export const DEFAULT_SOURCES_FILE = join(ROOT, 'singleuser', 'client', 'app', 'default-sources.json');

/** Where a fetched release's archive is kept, by its SHA-256: at the repo's root, so npm ci, which empties node_modules, keeps it. */
export const DEFAULT_SOURCES_CACHE = join(ROOT, '.cache', 'default-sources');

/** Where the release kind unpacks the archives, a folder for each set of pins. */
export const LIBRARIES_CACHE = join(ROOT, '.cache', 'libraries');

/** The asset of a libraries' repo's release that holds its source archive, which its release script writes. */
export const SOURCE_ARCHIVE = 'source.zip';

/** The command that fetches the pinned archives, which an error names when one isn't fetched. */
export const FETCH_COMMAND = 'npm run fetch:libraries';

/** A published release of a libraries' repo, as default-sources.json pins it. */
export interface PinnedArchive {
  /** The default source's name, which names its folder once unpacked */
  name: string;
  /** Its repo, such as github.com/micro-quant/brickutils */
  repo: string;
  /** The release's tag, such as v1.4.11 */
  ref: string;
  /** The SHA-256 of the release's source.zip */
  sha256: string;
}

/**
 * Where the release comes from:
 * - `tree`: the libraries in `root`, Python's and R's, and the samples in `samples`;
 * - `release`: the archives of the pinned releases, kept in `cache`, unpacked into `root`, in the
 *   layout libraryFolders() reads, the first time it's read (unpackRelease()). The samples are
 *   the folder of the archive that holds dagboards/index.json.
 */
export type LibrarySource = TreeSource | ReleaseSource;

export interface TreeSource {
  kind: 'tree';
  /** The libraries' root, in either layout of libraryFolders() */
  root: string;
  /** The folder of the samples: dagboards/, each a .dgb file, with their index.json, and answers/ */
  samples: string;
}

export interface ReleaseSource {
  kind: 'release';
  /** The folder the archives are unpacked into, in either layout of libraryFolders() */
  root: string;
  /** The folder the fetched archives are kept in, each as <sha256>.zip */
  cache: string;
  archives: PinnedArchive[];
}

/** The libraries in `root` and the samples beside them, as this commit has them. */
export const treeSource = (root: string): TreeSource => ({ kind: 'tree', root, samples: root });

/** default-sources.json's entries, checked. */
export const readPins = (file = DEFAULT_SOURCES_FILE): DefaultSourceEntry[] => parseDefaultSources(JSON.parse(readFileSync(file, 'utf8'))).sources;

/**
 * The release that `file`'s pins give, whose archives are kept in `cache` and unpacked into a
 * folder of `unpacked` named by the pins, so pins that move unpack afresh. Reads no archive.
 * Throws when an entry names no SHA-256 of its release's archive, which npm run pin sets.
 */
export function pinnedRelease(file = DEFAULT_SOURCES_FILE, { cache = DEFAULT_SOURCES_CACHE, unpacked = LIBRARIES_CACHE } = {}): ReleaseSource {
  const archives = readPins(file).map((entry): PinnedArchive => {
    const { name, repo, ref, sha256 } = entry;
    if (sha256 === undefined) {
      throw new Error(`The default source ${name} names no SHA-256 of its release's ${SOURCE_ARCHIVE}: pin it with npm run pin -- ${name} ${ref}`);
    }
    return { name, repo, ref, sha256 };
  });
  const key = createHash('sha256').update(archives.map(({ name, sha256 }) => `${name} ${sha256}\n`).join('')).digest('hex').slice(0, 16);
  return { kind: 'release', root: join(unpacked, key), cache, archives };
}

/** The default library's release, which the app's samples' picture and the tests read: this commit's tree. */
export const LIBRARY_RELEASE: LibrarySource = treeSource(join(ROOT, 'userlibs'));

/** Where `archive` is kept in `cache` once it's fetched. */
export const cachedArchive = (archive: Pick<PinnedArchive, 'sha256'>, cache = DEFAULT_SOURCES_CACHE): string => join(cache, `${archive.sha256}.zip`);

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The release's public download URL of `archive`'s source.zip, on GitHub, which serves it without a token. */
export function sourceArchiveUrl(archive: Pick<PinnedArchive, 'name' | 'repo' | 'ref'>): string {
  const [host, owner, repo, ...rest] = archive.repo.split('/');
  if (host !== 'github.com' || owner === undefined || repo === undefined || rest.length > 0) {
    throw new Error(`The default source ${archive.name} is at ${archive.repo}: only GitHub's releases are fetched`);
  }
  return `https://github.com/${owner}/${repo}/releases/download/${archive.ref.split('/').map(encodeURIComponent).join('/')}/${SOURCE_ARCHIVE}`;
}

/** What fetchDefaultSources and downloadArchive fetch with. */
export interface FetchOptions {
  fetch?: typeof globalThis.fetch;
  /** How many times a download is tried, when the network or the server fails. Default: 3. */
  attempts?: number;
  /** The wait before the second try, in ms, which doubles with each. Default: 1000. */
  retryDelay?: number;
  log?: (line: string) => void;
}

/**
 * The bytes of `archive`'s source.zip, from its release's public download URL. A network error, a
 * 429 or a 5xx is tried again, up to `attempts` times in all; any other failure rejects at once,
 * with what the release is and why.
 */
export async function downloadArchive(
  archive: Pick<PinnedArchive, 'name' | 'repo' | 'ref'>,
  { fetch = globalThis.fetch, attempts = 3, retryDelay = 1000, log = console.error }: FetchOptions = {},
): Promise<Uint8Array> {
  const url = sourceArchiveUrl(archive);
  const what = `${SOURCE_ARCHIVE} of ${archive.repo}'s release ${archive.ref}, the default source ${archive.name}`;
  for (let attempt = 1; ; attempt++) {
    let failure: string;
    try {
      log(`Fetching ${url}`);
      const response = await fetch(url);
      if (response.ok) {
        return new Uint8Array(await response.arrayBuffer());
      }
      failure = `${response.status} ${response.statusText}`.trimEnd();
      if (response.status !== 429 && response.status < 500) {
        const hint = [401, 403, 404].includes(response.status) ? `: is the release published, with ${SOURCE_ARCHIVE}, in a public repo?` : '';
        throw new Error(`Could not fetch the ${what}: ${failure}${hint}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Could not fetch')) throw err;
      failure = err instanceof Error ? err.message : String(err);
    }
    if (attempt >= attempts) {
      throw new Error(`Could not fetch the ${what}, in ${attempts} tries: ${failure}`);
    }
    await new Promise((done) => setTimeout(done, retryDelay * 2 ** (attempt - 1)));
  }
}

/** What fetchDefaultSources reads with. */
export interface FetchDefaultSourcesOptions extends FetchOptions {
  /** The default sources' file. Default: the app's default-sources.json. */
  file?: string;
  /** Where the fetched archives are kept. Default: DEFAULT_SOURCES_CACHE. */
  cache?: string;
}

/**
 * Fetches the source archive of each default source of `file` that names its release's archive's
 * SHA-256, from the release's public download URL, and keeps it in `cache`, by its SHA-256, once
 * it's checked against the pin. It makes no request for an entry that names none, or for an
 * archive already kept with the pinned bytes. Rejects when an archive can't be fetched or isn't
 * the one pinned.
 */
export async function fetchDefaultSources({ file = DEFAULT_SOURCES_FILE, cache = DEFAULT_SOURCES_CACHE, ...options }: FetchDefaultSourcesOptions = {}): Promise<void> {
  for (const { sha256, ...entry } of readPins(file)) {
    if (sha256 === undefined) continue;
    const path = cachedArchive({ sha256 }, cache);
    if (existsSync(path) && sha256Of(readFileSync(path)) === sha256) continue;
    const bytes = await downloadArchive(entry, options);
    const digest = sha256Of(bytes);
    if (digest !== sha256) {
      throw new Error(`The ${SOURCE_ARCHIVE} of ${entry.repo}'s release ${entry.ref}, the default source ${entry.name}, isn't the one ${basename(file)} pins: its SHA-256 is ${digest}, not ${sha256}`);
    }
    keepArchive(bytes, path);
  }
}

/** Writes an archive's `bytes` to `path`: beside it first, then moved, so a fetch stopped midway leaves no part of it. */
export function keepArchive(bytes: Uint8Array, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.${process.pid}.part`;
  writeFileSync(part, bytes);
  renameSync(part, path);
}

/** A file of a zip: its path, whether it's executable, as its Unix mode says, and its bytes. */
export interface ZipFile {
  path: string;
  executable: boolean;
  bytes: Uint8Array;
}

/**
 * The files of the zip `bytes`, `where`, in the order of its central directory, stored or
 * deflated, as a release's source.zip is. Refuses zip64, an encrypted entry, and a path that
 * would leave the folder it's unpacked into.
 */
export function readZip(bytes: Uint8Array, where: string): ZipFile[] {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) {
    throw new Error(`${where} isn't a zip`);
  }
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  if (count === 0xffff || offset === 0xffffffff) {
    throw new Error(`${where} is a zip64, which a release's source archive isn't`);
  }
  const files: ZipFile[] = [];
  for (let n = 0; n < count; n++) {
    if (data.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`${where}'s central directory is broken`);
    }
    const flags = data.readUInt16LE(offset + 8);
    const method = data.readUInt16LE(offset + 10);
    const compressed = data.readUInt32LE(offset + 20);
    const size = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28);
    const next = offset + 46 + nameLength + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
    const external = data.readUInt32LE(offset + 38);
    const local = data.readUInt32LE(offset + 42);
    const path = data.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset = next;
    if (path.endsWith('/')) continue;
    if (path.startsWith('/') || path.includes('\\') || path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
      throw new Error(`${where} holds ${JSON.stringify(path)}, which isn't a relative path inside it`);
    }
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) {
      throw new Error(`${where}'s ${path} is encrypted or compressed with method ${method}: only stored and deflated files are read`);
    }
    if (data.readUInt32LE(local) !== 0x04034b50) {
      throw new Error(`${where}'s ${path} has no local header`);
    }
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const raw = data.subarray(start, start + compressed);
    const content = method === 0 ? raw : inflateRawSync(raw);
    if (content.length !== size) {
      throw new Error(`${where}'s ${path} unpacks to ${content.length} bytes, not ${size}`);
    }
    files.push({ path, executable: ((external >>> 16) & 0o111) !== 0, bytes: new Uint8Array(content) });
  }
  return files;
}

/** An archive of the release once it's unpacked: its folder in the release's root, and whether it holds the samples. */
export interface UnpackedArchive {
  archive: PinnedArchive;
  folder: string;
  samples: boolean;
}

/** The samples' index, whose archive holds the samples. */
const SAMPLES_INDEX = 'dagboards/index.json';

/**
 * Where `archive`'s files go in the release's root, from the paths it holds: a library at its
 * top, as brickutils' repo has it, to the language's folder, py/<name> or r/<name>; a repo with
 * its libraries in py/ and r/, as the samples' repo has them, to a folder of its own, <name>, so
 * <name>/py, <name>/r, and its samples, <name>/dagboards and <name>/answers.
 */
function archiveFolder(archive: PinnedArchive, paths: ReadonlySet<string>): string {
  if (paths.has(LANGUAGES.py)) return join('py', archive.name);
  if (paths.has(LANGUAGES.r)) return join('r', archive.name);
  if (Object.entries(LANGUAGES).some(([language, marker]) => paths.has(`${language}/${marker}`))) {
    if (archive.name in LANGUAGES) {
      throw new Error(`The default source ${archive.name} has a language's folder's name, which its folder can't take`);
    }
    return archive.name;
  }
  throw new Error(`${archive.repo}'s release ${archive.ref}, the default source ${archive.name}, holds no library at its top, or in py/ or r/`);
}

// Each archive's folder and whether it holds the samples, by its SHA-256, once read in this process
const layouts = new Map<string, { folder: string; samples: boolean }>();

/** The bytes of `archive`, from `cache`, checked against its pin. */
function readArchive(archive: PinnedArchive, cache: string): Buffer {
  const path = cachedArchive(archive, cache);
  const what = `${archive.repo}'s release ${archive.ref}, the default source ${archive.name}`;
  if (!existsSync(path)) {
    throw new Error(`The source archive of ${what}, isn't fetched: run ${FETCH_COMMAND}`);
  }
  const bytes = readFileSync(path);
  if (sha256Of(bytes) !== archive.sha256) {
    throw new Error(`${path} isn't the source archive of ${what} that's pinned: run ${FETCH_COMMAND}, which fetches it again`);
  }
  return bytes;
}

/**
 * Unpacks each archive of `source` from its cache into its folder in the release's root, where
 * it isn't unpacked yet, and gives each one's folder. Each is unpacked into a folder beside the
 * root and moved into place, so a process that's stopped leaves no part of one, and processes
 * that unpack the same archive at once agree. Throws when an archive isn't fetched, isn't the
 * one pinned, or holds no library.
 */
export function unpackRelease(source: ReleaseSource): UnpackedArchive[] {
  return source.archives.map((archive) => {
    let layout = layouts.get(archive.sha256);
    let files: ZipFile[] | undefined;
    if (layout === undefined) {
      files = readZip(readArchive(archive, source.cache), cachedArchive(archive, source.cache));
      const paths = new Set(files.map(({ path }) => path));
      layout = { folder: archiveFolder(archive, paths), samples: paths.has(SAMPLES_INDEX) };
      layouts.set(archive.sha256, layout);
    }
    const folder = join(source.root, layout.folder);
    if (!existsSync(folder)) {
      files ??= readZip(readArchive(archive, source.cache), cachedArchive(archive, source.cache));
      mkdirSync(dirname(folder), { recursive: true });
      const part = mkdtempSync(join(dirname(source.root), '.unpack-'));
      try {
        for (const file of files) {
          const path = join(part, ...file.path.split('/'));
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, file.bytes);
          if (file.executable) chmodSync(path, 0o755);
        }
        renameSync(part, folder);
      } catch (err) {
        // Another process moved its copy into place first
        if (!existsSync(folder)) throw err;
      } finally {
        rmSync(part, { recursive: true, force: true });
      }
    }
    return { archive, folder, samples: layout.samples };
  });
}

/** The libraries' root of `source`, unpacked first where it's a release's. */
function libraryRoot(source: LibrarySource): string {
  if (source.kind === 'release') unpackRelease(source);
  return source.root;
}

/**
 * The folders of the libraries of `language` in `root`, as the release scripts find them: in the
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
    }
  }
  return found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, folder]) => folder);
}

/** A library the release holds, as its pyproject.toml names it, and the folder of its sources. */
export interface ReleasedLibrary {
  /** What the app calls it, its [tool.bricks] name, such as examples, which its package is named too */
  name: string;
  /** Its distribution's name, such as microquant-examples */
  distribution: string;
  version: string;
  /** Its pyproject.toml, requirements.txt and modules, which its venv and its description are made from */
  source: string;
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
 * The libraries the release holds: each folder with a pyproject.toml in the tree, or in the
 * unpacked archives (libraryFolders()).
 */
export function releasedLibraries(source: LibrarySource = LIBRARY_RELEASE): ReleasedLibrary[] {
  return libraryFolders(libraryRoot(source), 'py')
    .map((folder) => {
      const text = readFileSync(join(folder, 'pyproject.toml'), 'utf8');
      return { name: tableValue(text, 'tool.bricks', 'name'), distribution: projectValue(text, 'name'), version: projectValue(text, 'version'), source: folder };
    });
}

/**
 * The R libraries, each with its package's code and its bricks, by name, as the tests and the
 * samples read them: each folder with a DESCRIPTION, in the tree or in the unpacked archives. A
 * repo's release script versions its R library with its Python library, so it refuses an R library
 * whose DESCRIPTION carries another version: in the tree, than the libraries' one version; in a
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
    throw new Error(`The library's release is ${[...versions][0]}, but its R libraries carry ${listed}`);
  }
  return libraries;
}

/** Refuses an archive of `source` whose R library carries another version than its Python library. */
function checkArchiveVersions(source: ReleaseSource): void {
  for (const { archive, folder } of unpackRelease(source)) {
    const held = (language: keyof typeof LANGUAGES) => libraryFolders(source.root, language).filter((found) => found === folder || found.startsWith(`${folder}${sep}`));
    const python = held('py').map((found) => projectValue(readFileSync(join(found, LANGUAGES.py), 'utf8'), 'version'))[0];
    if (python === undefined) continue;
    const other = held('r').map((found) => readDescription(readFileSync(join(found, LANGUAGES.r), 'utf8')))
      .filter(({ Version }) => Version !== python).map(({ Package, Version }) => `${Package ?? 'a package with no name'} ${Version ?? 'with no version'}`);
    if (other.length > 0) {
      throw new Error(`${archive.repo}'s release ${archive.ref} holds its Python library at ${python}, but its R libraries carry ${other.join(', ')}`);
    }
  }
}

/**
 * The folder of the release's samples: dagboards/, each a .dgb file, with their index.json, and
 * answers/. In the tree, the folder that holds them; in a release, the unpacked folder of the one
 * archive that holds dagboards/index.json.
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
 * The folder of the release's R library `name`, its DESCRIPTION's Package, for what reads its
 * files as they are, such as a test that serves them as a repo's.
 */
export function rLibraryFolder(name: string, source: LibrarySource = LIBRARY_RELEASE): string {
  const folder = libraryFolders(libraryRoot(source), 'r')
    .find((found) => (readDescription(readFileSync(join(found, 'DESCRIPTION'), 'utf8')).Package ?? basename(found)) === name);
  if (folder === undefined) {
    throw new Error(`The library's release has no R library ${name}`);
  }
  return folder;
}

/** Where describeLibraries keeps the libraries' descriptions, by a hash of what each is made from: at the repo's root, as the archives' cache. */
export const DESCRIPTIONS_CACHE = join(ROOT, '.cache', 'descriptions');

/** The path of a library's description in its repo, as the libraries' release scripts commit it. */
export const descriptionPath = (name: string): string => `.dagboard/libraries/${name}.json`;

/** The protobuf that bridge-core pins, which describing the bricks in CPython needs, such as `protobuf==6.31.1`. */
export function protobufPin(): string {
  const [bridgeCore] = BRIDGE_CORE_PATH;
  const pin = projectDependencies(readFileSync(join(bridgeCore, 'pyproject.toml'), 'utf8')).find((requirement) => parseRequirement(requirement).name === 'protobuf');
  if (!pin) {
    throw new Error(`${bridgeCore}/pyproject.toml pins no protobuf`);
  }
  return pin;
}

function runOutput(command: string, args: string[]): string {
  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 26 });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
  return result.stdout;
}

// The files under `folder`, by their paths from it, sorted, without tools' files: hidden ones, but
// the app's own folder, .dagboard/, which a repo keeps its libraries' descriptions in
function filesUnder(folder: string, from = folder): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter(({ name }) => (name === '.dagboard' || !name.startsWith('.')) && name !== '__pycache__' && name !== 'node_modules' && !name.endsWith('.egg-info'))
    .flatMap((entry) => (entry.isDirectory() ? filesUnder(join(folder, entry.name), from) : [relative(from, join(folder, entry.name))]))
    .sort();
}

// A hash of the files under each of `folders`
function folderHash(hash: ReturnType<typeof createHash>, folders: readonly string[]): void {
  for (const folder of folders) {
    for (const file of filesUnder(folder)) {
      hash.update(`${file}\0`).update(readFileSync(join(folder, file))).update('\0');
    }
  }
}

/**
 * A venv for `library`, with its requirements.txt and bridge-core's protobuf, in which bridge-core
 * imports its bricks to describe them, kept in `dir` while they and `python` are the same.
 */
function libraryVenv(python: string, library: ReleasedLibrary, dir: string, version: string): string {
  const requirements = join(library.source, 'requirements.txt');
  if (!existsSync(requirements)) {
    throw new Error(`${library.source} has no requirements.txt to describe its bricks with`);
  }
  const stamp = createHash('sha256').update(version).update(readFileSync(requirements)).update(protobufPin()).digest('hex');
  const executable = join(dir, 'bin', 'python');
  if (!existsSync(join(dir, 'stamp')) || readFileSync(join(dir, 'stamp'), 'utf8') !== stamp) {
    console.error(`Installing ${requirements} in ${dir}`);
    rmSync(dir, { recursive: true, force: true });
    runOutput(python, ['-m', 'venv', dir]);
    runOutput(executable, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '-r', requirements, protobufPin()]);
    writeFileSync(join(dir, 'stamp'), stamp);
  }
  return executable;
}

/** What describeLibraries describes with. */
export interface DescribeOptions {
  /** The libraries to describe, by name. Default: every Python library of the release. */
  only?: ReadonlySet<string>;
  /** A CPython 3.11 or later, whose pip installs each library's requirements. Default: build/python.ts's. */
  python?: string;
  /** Where the descriptions are kept. Default: DESCRIPTIONS_CACHE. */
  cache?: string;
  /** Where each library's venv is kept. Default: this package's .build/. */
  venvs?: string;
}

/**
 * Each Python library of `source`'s description, by its name: the JSON of `python -m
 * bridge_core.library <folder> --browser`, as the libraries' release scripts commit it at
 * `.dagboard/libraries/<name>.json`, without its indents. Each is described in a venv of its own,
 * with its requirements, the first time, and then read from `cache`, by a hash of its files,
 * bridge-core's and the Python's version, so the tests that serve the libraries as repos describe
 * them once.
 */
export function describeLibraries(
  source: LibrarySource = LIBRARY_RELEASE, { only, python = defaultPython(), cache = DESCRIPTIONS_CACHE, venvs = join(PACKAGE, '.build') }: DescribeOptions = {},
): Map<string, string> {
  let version: string | undefined;
  return new Map(releasedLibraries(source).filter(({ name }) => only === undefined || only.has(name)).map((library) => {
    version ??= runOutput(python, ['-VV']);
    const hash = createHash('sha256').update(version);
    folderHash(hash, [library.source, ...BRIDGE_CORE_PATH]);
    const file = join(cache, `${library.name}-${hash.digest('hex').slice(0, 16)}.json`);
    if (!existsSync(file)) {
      const tmp = mkdtempSync(join(tmpdir(), 'describe-'));
      try {
        const venv = libraryVenv(python, library, join(venvs, `venv-${basename(library.source)}`), version);
        const described = JSON.parse(describeInCPython(venv, library.source, tmp)) as { name?: unknown };
        if (described.name !== library.name) {
          throw new Error(`bridge-core described ${library.source} as the library ${String(described.name)}, not ${library.name}`);
        }
        mkdirSync(cache, { recursive: true });
        writeFileSync(`${file}.${process.pid}.part`, `${JSON.stringify(described)}\n`);
        renameSync(`${file}.${process.pid}.part`, file);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
    return [library.name, readFileSync(file, 'utf8')] as const;
  }));
}

// The files under `folder`, by their paths from it under `to`, as a repo holds them, without tools' files
function repoFiles(folder: string, to = ''): [string, Uint8Array][] {
  return filesUnder(folder).map((path) => [`${to}${path.split(sep).join('/')}`, readFileSync(join(folder, path))]);
}

/**
 * The files of each default source's repo at the release tag it names, by the source's name and
 * then by path, as the tests serve them, with each Python library's description where the repo
 * keeps none (describeLibraries). A published release's repo is its archive, as it unpacks. The
 * tree's are laid out as the libraries' repos lay theirs: a source of one Python library holds it
 * at its top, as brickutils' repo does, and any other holds its Python library in py/, its R
 * library in r/, and the samples' dagboards/, as the samples' repo does.
 */
export function defaultSourceRepos(
  source: LibrarySource = LIBRARY_RELEASE,
  { file = DEFAULT_SOURCES_FILE, describe = (only) => describeLibraries(source, { ...options, only }), ...options }: DescribeOptions & {
    /** The default sources' file. Default: the app's default-sources.json. */
    file?: string;
    /** Describes the Python libraries `only` names, by name. Default: describeLibraries. */
    describe?: (only: ReadonlySet<string>) => Map<string, string>;
  } = {},
): Map<string, Map<string, Uint8Array>> {
  const pins = readPins(file);
  const repos = new Map<string, Map<string, Uint8Array>>();
  if (source.kind === 'release') {
    for (const { archive, folder } of unpackRelease(source)) {
      repos.set(archive.name, new Map(repoFiles(folder)));
    }
  } else {
    const pythonLibraries = releasedLibraries(source);
    const r = plannedRLibraries(source);
    let samples = false;
    for (const pin of pins) {
      const own = pythonLibraries.filter(({ name }) => pin.libraries.includes(name));
      const rOwn = r.filter(({ name }) => pin.libraries.includes(name));
      if (own.length + rOwn.length !== pin.libraries.length || own.length > 1 || rOwn.length > 1) {
        throw new Error(`The default source ${pin.name} holds ${pin.libraries.join(', ')}, which the library's release doesn't hold as one Python library and one R library at most`);
      }
      if (own.length === 1 && rOwn.length === 0) {
        repos.set(pin.name, new Map(repoFiles(own[0]!.source)));
        continue;
      }
      if (samples) {
        throw new Error(`The default sources ${pin.name} and another both hold the samples, which the library's release holds once`);
      }
      samples = true;
      repos.set(pin.name, new Map([
        ...own.flatMap((library) => repoFiles(library.source, 'py/')),
        ...rOwn.flatMap(({ name }) => repoFiles(rLibraryFolder(name, source), 'r/')),
        ...repoFiles(join(releasedSamples(source), 'dagboards'), 'dagboards/'),
      ]));
    }
  }
  const python = new Set(releasedLibraries(source).map(({ name }) => name));
  const lacking = new Set(pins.flatMap(({ name, libraries }) => libraries.filter((library) => python.has(library) && repos.get(name)?.has(descriptionPath(library)) === false)));
  const described = describe(lacking);
  for (const { name, libraries } of pins) {
    for (const library of libraries) {
      const text = described.get(library);
      if (text !== undefined && repos.get(name)?.has(descriptionPath(library)) === false) {
        repos.get(name)!.set(descriptionPath(library), new TextEncoder().encode(text));
      }
    }
  }
  return repos;
}
