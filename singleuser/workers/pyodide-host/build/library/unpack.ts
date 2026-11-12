// Unpacking the pinned releases' archives, from the cache, into the layout libraryFolders() reads.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { detectFormat } from '@microquant/contracts/repo-layout';
import { cachedArchive, FETCH_COMMAND, LANGUAGES, type PinnedArchive, type ReleaseSource, sha256Of } from './sources.ts';
import { readZip, type ZipFile } from './zip.ts';

/** An archive of the release once it's unpacked: its folder in the release's root, and whether it holds the samples. */
export interface UnpackedArchive {
  archive: PinnedArchive;
  folder: string;
  samples: boolean;
}

/** The samples' index, whose archive holds the samples. */
export const SAMPLES_INDEX = 'dagboards/index.json';

/**
 * Where `archive`'s files go in the release's root, from the paths it holds: a workspace in
 * format 4, with its settings.json and its libraries in logicbricks/, to a folder of its own,
 * <name>, which releasedLibraries() reads as one; a library at its top, as brickutils' repo has it,
 * to the language's folder, py/<name> or r/<name>; a repo with its libraries in py/ and r/, as the
 * samples' repo has them, to a folder of its own, <name>, so <name>/py, <name>/r, and its samples,
 * <name>/dagboards and <name>/answers.
 */
function archiveFolder(archive: PinnedArchive, paths: ReadonlySet<string>): string {
  const detected = detectFormat(paths);
  const format4 = detected.format === 4 && detected.by === 'format 4 files';
  if (!format4 && paths.has(LANGUAGES.py)) return join('py', archive.name);
  if (!format4 && paths.has(LANGUAGES.r)) return join('r', archive.name);
  if (format4 || Object.entries(LANGUAGES).some(([language, marker]) => paths.has(`${language}/${marker}`))) {
    if (archive.name in LANGUAGES) {
      throw new Error(`The default source ${archive.name} has a language's folder's name, which its folder can't take`);
    }
    return archive.name;
  }
  throw new Error(`${archive.repo}'s release ${archive.ref}, the default source ${archive.name}, holds no library at its top, in py/ or r/, or in logicbricks/`);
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
