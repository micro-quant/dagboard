// The default library's release, which the assets take the brick libraries from, and the app and
// the site their samples: each library's wheel, or an R library's source package, and version,
// and the samples. LIBRARY_RELEASE is the one place that says where the release comes from. It
// has two kinds:
// - `tree`: this commit's libraries and samples, in userlibs/, which the library's own script,
//   userlibs/release/release.py, builds;
// - `release`: the published releases of the libraries' repos that the app's default-sources.json
//   names, each by its tag and the SHA-256 of its source archive, source.zip, the repo's libraries
//   and samples in the repo's own layout. fetchDefaultSources() (npm run fetch:libraries) fetches
//   each archive from the release's public download URL, checks it against the pin and keeps it
//   in a cache at the repo's root, by its SHA-256, so npm ci keeps it and a build fetches it once.
//   Whatever reads the release then unpacks the archives from the cache, synchronously, into one
//   folder in the layout libraryFolders() reads, the first time it's read, so that the source
//   stays a plain value that a module can read as it loads. pip builds the wheels from the
//   unpacked folders, and the R libraries are read from theirs.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { parseDefaultSources, type DefaultSourceEntry } from '@microquant/contracts/sources';
import type { RLibrary } from '@microquant/r-bridge/library';
import { readDescription, readRLibrary } from '@microquant/r-bridge/read-library';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url)).replace(/\/$/, '');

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
 * - `tree`: the libraries in `root`, Python's and R's, and the samples in `samples`, which
 *   `script` releases. The hosts' builds take the R libraries from the release's source packages
 *   of them, as they take the wheels;
 * - `release`: the archives of the pinned releases, kept in `cache`, unpacked into `root`, in the
 *   layout libraryFolders() reads, the first time it's read (unpackRelease()). The samples are
 *   the folder of the archive that holds dagboards/index.json.
 */
export type LibrarySource = TreeSource | ReleaseSource;

export interface TreeSource {
  kind: 'tree';
  script: string;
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

/** The libraries in `root` and the samples beside them, as this commit has them, which userlibs/release/release.py releases. */
export const treeSource = (root: string): TreeSource => ({ kind: 'tree', script: join(ROOT, 'userlibs', 'release', 'release.py'), root, samples: root });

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

/** The default library's release, which the assets, the app and the tests read: this commit's tree. */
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
  /** Its pyproject.toml, requirements.txt and modules, which its venv and its file are made from */
  source: string;
}

/** What release.py's build writes in manifest.json (userlibs/release/README.md). */
export interface Manifest {
  format: string;
  version: string;
  commit: string;
  dirty: boolean;
  previous: { tag: string; version: string | null; commit: string } | null;
  /** Each library's wheel, or an R library's source package, <Package>_<Version>.tar.gz */
  libraries: ({ name: string; distribution: string; sha256: string } & ({ wheel: string } | { package: string }))[];
  /** Each sample's file, by its path in the release, such as dagboards/index.json */
  samples: { path: string; sha256: string }[];
  bricks: { added: string[]; changed: string[]; removed: string[] };
}

/**
 * A release built into a folder: each library's wheel by its distribution, and its R libraries.
 * The tree's has the manifest its script writes; a published release's manifest is its own asset,
 * which its source archive doesn't hold.
 */
export interface Release {
  manifest?: Manifest;
  wheels: Map<string, string>;
  rLibraries: RLibrary[];
}

export const MANIFEST_FORMAT = 'library-release/1';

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
 * tree, or in the unpacked archives, as release.py finds them (libraryFolders()).
 */
export function releasedLibraries(source: LibrarySource = LIBRARY_RELEASE): ReleasedLibrary[] {
  return libraryFolders(libraryRoot(source), 'py')
    .map((folder) => {
      const text = readFileSync(join(folder, 'pyproject.toml'), 'utf8');
      return { name: tableValue(text, 'tool.bricks', 'name'), distribution: projectValue(text, 'name'), version: projectValue(text, 'version'), source: folder };
    });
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

function runScript(python: string, args: string[]): void {
  const result = spawnSync(python, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) {
    throw new Error(`${python} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}

/**
 * Builds the release into `out`, an empty folder, with `python`, a CPython 3.11 or later whose pip
 * builds the wheels.
 * - The tree's: with its script, and checks it holds the wheels of releasedLibraries() and the
 *   source packages of plannedRLibraries(), at their versions. A build of the app is no release,
 *   so it lists the bricks changed since HEAD, not since the previous release: that works in CI's
 *   shallow clones, and whether or not the version moved.
 * - A published release's: each library's wheel with pip wheel --no-deps of its unpacked folder,
 *   as the repos' release scripts build it, and the R libraries read from their folders, which
 *   needs neither the script nor git.
 */
export function buildRelease(python: string, out: string, source: LibrarySource = LIBRARY_RELEASE): Release {
  if (source.kind === 'release') {
    mkdirSync(out, { recursive: true });
    const wheels = new Map(releasedLibraries(source).map((library) => [library.distribution, buildLibraryWheel(python, library, out)] as const));
    return { wheels, rLibraries: releasedRLibraries(source) };
  }
  runScript(python, [source.script, 'build', '--out', out, '--python', python, '--since', 'HEAD']);
  const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as Manifest;
  return { manifest, wheels: releaseWheels(manifest, out, releasedLibraries(source)), rLibraries: releaseRLibraries(manifest, out, plannedRLibraries(source)) };
}

/**
 * Builds `library`'s wheel into `out` with `python`'s pip wheel --no-deps, and gives its path.
 * Throws unless pip made one wheel, whose name starts with the library's distribution, as a
 * wheel's file name writes it, with _ for -, and its version.
 */
export function buildLibraryWheel(python: string, library: ReleasedLibrary, out: string): string {
  const into = mkdtempSync(join(out, 'wheel-'));
  try {
    runScript(python, ['-m', 'pip', 'wheel', '--no-deps', '--quiet', '--disable-pip-version-check', '-w', into, library.source]);
    const built = readdirSync(into).filter((file) => file.endsWith('.whl'));
    const prefix = `${library.distribution.replace(/[-_.]+/g, '_').toLowerCase()}-${library.version}-`;
    if (built.length !== 1 || !built[0]!.toLowerCase().startsWith(prefix)) {
      throw new Error(`pip wheel made ${built.join(', ') || 'no wheel'} for ${library.distribution} ${library.version}`);
    }
    const path = join(out, built[0]!);
    renameSync(join(into, built[0]!), path);
    return path;
  } finally {
    rmSync(into, { recursive: true, force: true });
  }
}

/**
 * The R libraries the release holds, without the rest of the release. The tree's from their
 * source packages: `python`, a CPython 3.11 or later, writes them into `out` with the script's
 * r-packages, which needs no pip, and each is read as buildRelease reads it. A published
 * release's from their unpacked folders, as releasedRLibraries() reads them, which needs neither
 * `python` nor `out`. The webR host's build takes them so.
 */
export function buildRPackages(python: string, out: string, source: LibrarySource = LIBRARY_RELEASE): RLibrary[] {
  if (source.kind === 'release') {
    return releasedRLibraries(source);
  }
  runScript(python, [source.script, 'r-packages', '--out', out]);
  return plannedRLibraries(source).map(({ name, version }) => readRPackage(join(out, `${name}_${version}.tar.gz`), name, version));
}

/**
 * The wheel of each of `planned` in the release in `dir`, by distribution, once its manifest has
 * those libraries alone, at their version, and each wheel is the file it names.
 */
export function releaseWheels(manifest: Manifest, dir: string, planned: ReleasedLibrary[]): Map<string, string> {
  if (manifest.format !== MANIFEST_FORMAT) {
    throw new Error(`${dir}'s manifest is ${manifest.format}, not ${MANIFEST_FORMAT}`);
  }
  const wheels = manifest.libraries.flatMap((library) => ('wheel' in library ? [library] : []));
  const held = wheels.map(({ distribution }) => `${distribution} ${manifest.version}`).sort();
  const wanted = planned.map(({ distribution, version }) => `${distribution} ${version}`).sort();
  if (held.join() !== wanted.join()) {
    throw new Error(`The library's release holds ${held.join(', ') || 'nothing'}, not ${wanted.join(', ') || 'nothing'}`);
  }
  return new Map(wheels.map(({ distribution, wheel, sha256 }) => {
    const path = join(dir, wheel);
    if (!isFile(path, sha256)) {
      throw new Error(`${path} isn't the wheel the release's manifest names`);
    }
    return [distribution, path];
  }));
}

/**
 * The R library in each of `planned`'s source packages in the release in `dir`, by name,
 * once its manifest has those R libraries alone, at their version, and each package is the file
 * it names.
 */
export function releaseRLibraries(manifest: Manifest, dir: string, planned: { name: string; version: string }[]): RLibrary[] {
  const packages = manifest.libraries.flatMap((library) => ('package' in library ? [library] : []));
  const held = packages.map(({ name }) => `${name} ${manifest.version}`).sort();
  const wanted = planned.map(({ name, version }) => `${name} ${version}`).sort();
  if (held.join() !== wanted.join()) {
    throw new Error(`The library's release holds the R libraries ${held.join(', ') || 'none'}, not ${wanted.join(', ') || 'none'}`);
  }
  return packages.map(({ name, package: file, sha256 }) => {
    const path = join(dir, file);
    if (!isFile(path, sha256)) {
      throw new Error(`${path} isn't the R package the release's manifest names`);
    }
    return readRPackage(path, name, manifest.version);
  }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const isFile = (path: string, sha256: string): boolean => existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === sha256;

/** The R library in the source package at `path`, which tar unpacks: its folder, `name`, as R CMD build lays it out, at `version`. */
export function readRPackage(path: string, name: string, version: string): RLibrary {
  if (!existsSync(path)) {
    throw new Error(`${path}, the R library ${name}'s source package, isn't there`);
  }
  const tmp = mkdtempSync(join(tmpdir(), 'r-package-'));
  try {
    const result = spawnSync('tar', ['-xzf', path, '-C', tmp], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      throw new Error(`tar couldn't unpack ${path}: ${result.error?.message ?? result.stderr}`);
    }
    if (!existsSync(join(tmp, name, 'DESCRIPTION'))) {
      throw new Error(`${path} has no ${name}/DESCRIPTION, so it isn't the R library ${name}'s source package`);
    }
    const library = readRLibrary(join(tmp, name));
    if (library.name !== name || library.version !== version) {
      throw new Error(`${path} holds ${library.name} ${library.version}, not ${name} ${version}`);
    }
    return library;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
