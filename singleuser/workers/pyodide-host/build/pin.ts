// Pins a default source to a published release of its libraries' repo, by its tag:
//   npm run pin -- <name> <tag>
// such as `npm run pin -- brickutils v1.4.12`. It fetches the release's source.zip from its public
// download URL and keeps it in the cache (build/library.ts), then sets, from the archive:
// - the source's entry in the app's default-sources.json: its tag, `ref`, which a new workspace
//   reads it at, and the archive's SHA-256, which the builds and tests that read the release check;
// - the versions of the libraries it holds: the Python libraries' in this package's
//   src/packages.json, which the assets' build writes too, and the R libraries' in the webR
//   host's src/libraries.json;
// - where it holds the samples, the copy of their index that @microquant/samples keeps,
//   singleuser/samples/src/index.json, which the app's pages read without the archive.
// A release whose libraries don't carry its tag's version is refused, as the app's build refuses
// it. When the samples changed, their snapshots are recorded again after the pin, with
// npm run record --workspace @microquant/samples.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { libraryTagVersion, type DefaultSourceEntry } from '@microquant/contracts/sources';
import { readDescription } from '@microquant/r-bridge/read-library';
import {
  cachedArchive, DEFAULT_SOURCES_CACHE, DEFAULT_SOURCES_FILE, downloadArchive, type FetchOptions, keepArchive, projectValue, readPins, readZip,
  sourceArchiveUrl,
} from './library.ts';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url)).replace(/\/$/, '');

const USAGE = 'Usage: npm run pin -- <name> <tag>, such as npm run pin -- brickutils v1.4.12';

/** The files a pin sets. */
export interface PinFiles {
  /** The app's default-sources.json */
  pins: string;
  /** The Pyodide host's src/packages.json */
  packages: string;
  /** The webR host's src/libraries.json */
  rLibraries: string;
  /** The samples' copy of their index, which @microquant/samples reads */
  samplesIndex: string;
}

export const PIN_FILES: PinFiles = {
  pins: DEFAULT_SOURCES_FILE,
  packages: join(ROOT, 'singleuser', 'workers', 'pyodide-host', 'src', 'packages.json'),
  rLibraries: join(ROOT, 'singleuser', 'workers', 'webr-host', 'src', 'libraries.json'),
  samplesIndex: join(ROOT, 'singleuser', 'samples', 'src', 'index.json'),
};

/** What pinRelease reads and writes with. */
export interface PinOptions extends FetchOptions {
  files?: PinFiles;
  /** Where the archive is kept. Default: DEFAULT_SOURCES_CACHE. */
  cache?: string;
}

/** What a pin set: the source's new entry, and the libraries its archive holds, Python's by distribution and R's by package. */
export interface Pinned {
  entry: DefaultSourceEntry;
  python: { distribution: string; version: string }[];
  r: { name: string; version: string }[];
  samples: boolean;
}

// A distribution's name as a lock names it: lower case, with - for runs of -, _ and .
const normalize = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-');

const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** A value on one line, as default-sources.json writes each entry: JSON with a space after each `:` and `,`. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (typeof value === 'object' && value !== null) {
    return `{ ${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${inline(item)}`).join(', ')} }`;
  }
  return JSON.stringify(value);
}

/** default-sources.json's text, in its layout: each source on a line of its own. */
export function formatPins(file: { format: string; sources: unknown[] }): string {
  const sources = file.sources.map((source) => `    ${inline(source)}`).join(',\n');
  return `{\n  "format": ${JSON.stringify(file.format)},\n  "sources": [\n${sources}\n  ]\n}\n`;
}

/**
 * Pins the default source `name` to its repo's release `ref`: fetches its archive, keeps it in
 * the cache, and sets `files` from it. Rejects a name default-sources.json doesn't list, a release
 * that can't be fetched or holds no Python library, one whose libraries don't carry its tag's
 * version, and a Python library that the Pyodide host's packages.json doesn't list.
 */
export async function pinRelease(name: string, ref: string, { files = PIN_FILES, cache = DEFAULT_SOURCES_CACHE, ...options }: PinOptions = {}): Promise<Pinned> {
  const raw = JSON.parse(readFileSync(files.pins, 'utf8')) as { format: string; sources: Record<string, unknown>[] };
  const listed = readPins(files.pins);
  const index = listed.findIndex((entry) => entry.name === name);
  if (index < 0) {
    throw new Error(`${files.pins} has no default source ${name}, but ${listed.map((entry) => entry.name).join(', ')}`);
  }
  const { title, repo, libraries } = listed[index]!;
  const archive = { name, repo, ref };
  sourceArchiveUrl(archive);
  const bytes = await downloadArchive(archive, options);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const zip = readZip(bytes, `${repo}'s ${ref} source archive`);
  const text = (path: string) => new TextDecoder().decode(zip.find((file) => file.path === path)!.bytes);
  const paths = new Set(zip.map(({ path }) => path));
  const python = ['pyproject.toml', 'py/pyproject.toml'].filter((path) => paths.has(path))
    .map((path) => ({ distribution: normalize(projectValue(text(path), 'name')), version: projectValue(text(path), 'version') }));
  const r = ['DESCRIPTION', 'r/DESCRIPTION'].filter((path) => paths.has(path)).map((path) => {
    const { Package, Version } = readDescription(text(path));
    return { name: Package ?? '', version: Version ?? '' };
  });
  if (python.length === 0) {
    throw new Error(`${repo}'s release ${ref} holds no Python library at its top or in py/, whose version its release is`);
  }
  const other = [...python.map(({ distribution, version }) => ({ name: distribution, version })), ...r].filter(({ version }) => libraryTagVersion(version) !== ref);
  if (other.length > 0) {
    throw new Error(`${repo}'s release ${ref} holds ${other.map((library) => `${library.name || 'a package with no name'} ${library.version}`).join(', ')}: a release's libraries carry its tag's version`);
  }

  const packages = JSON.parse(readFileSync(files.packages, 'utf8')) as { name: string; version: string }[];
  const missing = python.filter(({ distribution }) => !packages.some((pkg) => pkg.name === distribution));
  if (missing.length > 0) {
    throw new Error(`${files.packages} lists no ${missing.map(({ distribution }) => distribution).join(', ')}: build the Pyodide host's assets`);
  }
  keepArchive(bytes, cachedArchive({ sha256 }, cache));
  const entry = { name, title, repo, ref, libraries, sha256 };
  // The entry's other keys stay, in their order
  const sources = raw.sources.map((source, i) => (i === index ? { ...source, ref, sha256 } : source));
  writeFileSync(files.pins, formatPins({ ...raw, sources }));
  writeJson(files.packages, packages.map((pkg) => ({ ...pkg, version: python.find(({ distribution }) => distribution === pkg.name)?.version ?? pkg.version })));
  if (r.length > 0) {
    const rLibraries = existsSync(files.rLibraries) ? JSON.parse(readFileSync(files.rLibraries, 'utf8')) as { name: string; version: string }[] : [];
    const kept = rLibraries.filter((library) => !r.some(({ name: held }) => held === library.name));
    writeJson(files.rLibraries, [...kept, ...r].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));
  }
  const samples = paths.has('dagboards/index.json');
  if (samples) {
    writeFileSync(files.samplesIndex, zip.find((file) => file.path === 'dagboards/index.json')!.bytes);
  }
  return { entry, python, r, samples };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name, ref, ...rest] = process.argv.slice(2);
  if (name === undefined || ref === undefined || rest.length > 0) {
    console.error(USAGE);
    process.exitCode = 1;
  } else {
    try {
      const pinned = await pinRelease(name, ref);
      const held = [...pinned.python.map(({ distribution, version }) => `${distribution} ${version}`), ...pinned.r.map(({ name: library, version }) => `${library} ${version}`)];
      console.log(`Pinned ${name} to ${pinned.entry.repo}'s ${ref}, SHA-256 ${pinned.entry.sha256}: ${held.join(', ')}`);
      if (pinned.samples) {
        console.log('It holds the samples: record their snapshots again if they changed, with npm run record --workspace @microquant/samples');
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  }
}
