// Where the default library's release comes from: this commit's tree, or the published releases
// that the app's default-sources.json pins, with the paths of the pins and of the caches that a
// release's archives are fetched into and unpacked from.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDefaultSources, type DefaultSourceEntry } from '@microquant/contracts/sources';

const ROOT = fileURLToPath(new URL('../../../../..', import.meta.url)).replace(/\/$/, '');

/** Each language's folder in the libraries' root, and the file that makes a folder a library of it. */
export const LANGUAGES = { py: 'pyproject.toml', r: 'DESCRIPTION' } as const;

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

/** The SHA-256 of `bytes`, in hex. */
export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
