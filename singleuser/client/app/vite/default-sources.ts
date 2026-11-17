// The app's default sources: a new workspace starts with the sources default-sources.json lists,
// each a git repo at the release tag it names (@microquant/contracts/sources, default-sources.ts),
// and they hold the app's libraries, which its runtimes' assets don't. The browser reads them from
// their hosts as it reads any git source, and keeps them in the workspace, so the build fetches
// nothing for them: the monoserver's worker gets the list, __DEFAULT_SOURCES__, and describes their
// Python libraries' bricks from the files of them that each repo keeps at its release tags. It also
// gets, as __DEFAULT_SOURCE_TREES__, the listing of each repo's tree at the tag it pins, which
// default-trees.json keeps and `npm run pin` writes, so a new workspace reads their files with no
// request to GitHub's API, which answers only 60 requests an hour from an address without an
// account: many visitors behind one address, as in an office or a school, would use them up.
//
// The app's pages take the samples from the samples' default source: the welcome's row, the
// home's chips, the site's gallery and /samples/<file> (vite/samples.ts, defaultSamples). They
// show them before the monoserver has started, offline and before a workspace has read the
// source, so the build keeps its own picture of them, packed with the snapshots and pictures only
// the app has. SAMPLES_PICTURE says where it reads them from: the frozen copy of the libraries in
// this tree, which needs no network, or the samples' repo at the release tag default-sources.json
// names, from the release's source archive, which `npm run pin` pins and `npm run fetch:libraries`
// fetches.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAGBOARDS_FOLDER, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import {
  defaultSourcesLibraries as librariesOf, parseDefaultSources, type DefaultSourceEntry, type DefaultSourcePin, type DefaultSourcesFile,
} from '@microquant/contracts/sources';
import { parseSampleIndex, type Sample } from '@microquant/samples';
import { cachedArchive, DEFAULT_SOURCES_CACHE, DEFAULT_TREES_FILE, LIBRARY_RELEASE, readDefaultTrees, type DefaultTree } from '@microquant/pyodide-host/library';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';

/** The app's default-sources.json. */
const DEFAULT_SOURCES_FILE = fileURLToPath(new URL('../default-sources.json', import.meta.url));

/**
 * Where the build reads the samples' picture from: `tree`, the frozen copy of the libraries in
 * this tree, or `release`, the samples' repo at the release tag default-sources.json names. Moving
 * to `release` once the samples' repo is public is this one line.
 */
export const SAMPLES_PICTURE: SamplesPicture = { source: 'examples', from: 'tree' };

/** Where the build reads the samples' picture from: the default source that holds them, by name, and its copy. */
export interface SamplesPicture {
  source: string;
  from: 'tree' | 'release';
}

/** default-sources.json, checked. */
export const readDefaultSources = (file = DEFAULT_SOURCES_FILE): DefaultSourcesFile => parseDefaultSources(JSON.parse(readFileSync(file, 'utf8')));

/** The default sources of `file` as the monoserver's worker gets them: each one's repo, tag and libraries. */
export const defaultSourcePins = (file = DEFAULT_SOURCES_FILE): DefaultSourcePin[] =>
  readDefaultSources(file).sources.map(({ name, title, repo, ref, libraries }) => ({ name, title, repo, ref, libraries: [...libraries] }));

/**
 * The listings of the default sources' trees that the monoserver's worker gets, by the source's
 * name: those in `trees` of a source of `file`, of its repo at the tag it pins. A source with none,
 * as one whose listing is of an earlier tag, is read through its host's API.
 */
export function defaultSourceTrees(file = DEFAULT_SOURCES_FILE, trees = DEFAULT_TREES_FILE): Record<string, Pick<DefaultTree, 'ref' | 'commit' | 'entries'>> {
  const listed = readDefaultTrees(trees);
  return Object.fromEntries(readDefaultSources(file).sources.flatMap(({ name, repo, ref }) => {
    const tree = listed.find((each) => each.name === name && each.repo === repo && each.ref === ref);
    return tree === undefined ? [] : [[name, { ref, commit: tree.commit, entries: tree.entries }]];
  }));
}

/** The libraries the default sources of `file` hold, by name, sorted: the app's libraries. */
export const defaultSourcesLibraries = (file = DEFAULT_SOURCES_FILE): string[] => librariesOf(readDefaultSources(file).sources);

// The fetch and its cache are the Pyodide host's, whose builds fetch the pinned releases too
export { DEFAULT_SOURCES_CACHE, fetchDefaultSources, SOURCE_ARCHIVE } from '@microquant/pyodide-host/library';

/** The samples of the samples' default source, which the app's pages show. */
export interface DefaultSamples {
  /** The source's name. */
  name: string;
  /** Its samples, as its index lists them, checked. */
  samples: Sample[];
  /** A folder that holds its dagboards/, with their index. */
  folder: string;
  /** The libraries the default sources hold, by name, whose bricks the samples' dagboards name. */
  libraries: string[];
}

/** Where defaultSamples reads from. */
interface DefaultSamplesInputs {
  /** The default sources' file. Default: the app's default-sources.json. */
  file?: string;
  /** Where the picture comes from. Default: SAMPLES_PICTURE. */
  picture?: SamplesPicture;
  /** The frozen copy's root, which holds dagboards/. Default: the default library's release's. */
  root?: string;
  /** Where the releases' archives are, which fetchDefaultSources fetched. Default: DEFAULT_SOURCES_CACHE. */
  cache?: string;
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * The samples of the default source `picture` names: from the frozen copy's dagboards/ in `root`,
 * or from its release's archive in `cache`, which fetchDefaultSources fetched, whose dagboards/ it
 * writes beside the archive, in a folder named by its SHA-256, once. Throws when `file` lists no
 * such source, its release isn't pinned or fetched, or the samples' index isn't one the pages can show.
 */
export function defaultSamples({ file = DEFAULT_SOURCES_FILE, picture = SAMPLES_PICTURE, root = LIBRARY_RELEASE.root, cache = DEFAULT_SOURCES_CACHE }: DefaultSamplesInputs = {}): DefaultSamples {
  const { sources } = readDefaultSources(file);
  const entry = sources.find(({ name }) => name === picture.source);
  if (entry === undefined) {
    throw new Error(`${file} has no default source ${picture.source}, whose samples the app's pages show`);
  }
  const folder = picture.from === 'tree' ? root : releaseSamples(entry, cache);
  const index = join(folder, SAMPLES_INDEX);
  if (!existsSync(index)) {
    throw new Error(`${folder} has no ${SAMPLES_INDEX}, the samples the app's pages show`);
  }
  return { name: entry.name, samples: parseSampleIndex(JSON.parse(readFileSync(index, 'utf8')), `${SAMPLES_INDEX} of the default source ${entry.name}`), folder, libraries: librariesOf(sources) };
}

// The folder of `entry`'s release's dagboards/, written from its archive in `cache` once
function releaseSamples(entry: DefaultSourceEntry, cache: string): string {
  if (entry.sha256 === undefined) {
    throw new Error(`The default source ${entry.name} names no SHA-256 of its release's archive, which the samples' picture is read from: pin it with npm run pin -- ${entry.name} ${entry.ref}`);
  }
  const path = cachedArchive({ sha256: entry.sha256 }, cache);
  if (!existsSync(path)) {
    throw new Error(`The default source ${entry.name}'s archive, of ${entry.repo}'s release ${entry.ref}, isn't fetched: the build fetches it first (npm run fetch:libraries)`);
  }
  const bytes = readFileSync(path);
  if (sha256Of(bytes) !== entry.sha256) {
    throw new Error(`${path} isn't the archive of ${entry.repo}'s release ${entry.ref} that default-sources.json pins: fetch it again`);
  }
  const folder = join(cache, entry.sha256);
  if (!existsSync(join(folder, SAMPLES_INDEX))) {
    // Written beside and moved, so a build stopped midway leaves no part of it
    const part = `${folder}.${process.pid}.part`;
    rmSync(part, { recursive: true, force: true });
    for (const [name, file] of Object.entries(unzipSync(bytes))) {
      if (!name.startsWith(`${DAGBOARDS_FOLDER}/`) || name.endsWith('/')) continue;
      mkdirSync(dirname(join(part, name)), { recursive: true });
      writeFileSync(join(part, name), file);
    }
    rmSync(folder, { recursive: true, force: true });
    renameSync(part, folder);
  }
  return folder;
}
