// The app's default sources: the libraries of bricks and the sample dagboards a new workspace
// starts with, each a git repo at a release tag. `default-sources.json`, in the app, lists them,
// and the monoserver adds them to each new workspace as git sources at that tag, read from the
// repo's host as any git source is. From then on they're the workspace's own: the user may remove
// them, add them back, or take a newer release once they've reviewed it. Their libraries' bricks
// keep the ids the app gives the libraries, `<library>/<module.path>`, so every dagboard that names
// them keeps working whichever release the workspace is at.

import { parseVersionTag } from './git-versions.ts';
import { localNameProblem } from './namespaces.ts';

/** The format `default-sources.json` is in. */
export const DEFAULT_SOURCES_FORMAT = 'default-sources/2';

/** A default source, as `default-sources.json` lists it and the monoserver adds it to a new workspace. */
export interface DefaultSourceEntry {
  /** Its namespace in a workspace, a local name (localNameProblem), which no source the user adds may take. */
  name: string;
  /** What the app calls it. */
  title: string;
  /** Its repo's canonical URI, such as `github.com/micro-quant/brickutils`. */
  repo: string;
  /** The release tag a new workspace reads it at, such as `v1.4.11`. */
  ref: string;
  /**
   * The libraries of bricks it holds, by name, such as `examples` and `rexamples`: their bricks are
   * `<library>/<module.path>` in every workspace, so these names never change.
   */
  libraries: string[];
  /**
   * The SHA-256 of the release's source archive, `source.zip`, for the tools that read the release
   * when the app is built or tested (`npm run pin`, `npm run fetch:libraries`). The app itself
   * reads the repo. Default: none, so those tools fetch nothing for it.
   */
  sha256?: string;
}

/** `default-sources.json`. */
export interface DefaultSourcesFile {
  format: typeof DEFAULT_SOURCES_FORMAT;
  sources: DefaultSourceEntry[];
}

/** A default source as the monoserver's worker gets it from the app's build. */
export type DefaultSourcePin = Omit<DefaultSourceEntry, 'sha256'>;

const SHA256 = /^[0-9a-f]{64}$/u;
// <host>/<owner>/<repo>, as a published source's namespace is
const REPO = /^(github\.com|gitlab\.com)\/[\w.-]+\/[\w.-]+$/u;
// A library's name, as a brick's id holds it: no `/` or `.`
const LIBRARY = /^[A-Za-z_][A-Za-z0-9_]*$/u;

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `default-sources.json`'s contents, checked. Throws an Error that says what's wrong: another
 * format, or a source whose name a local source couldn't have, as one of the app's pages' or
 * another's, whose repo isn't on GitHub or GitLab, whose ref isn't a version tag, such as `v1.4.11`,
 * or whose libraries aren't names that another source's don't take too.
 */
export function parseDefaultSources(value: unknown): DefaultSourcesFile {
  if (!isRecord(value) || value.format !== DEFAULT_SOURCES_FORMAT) {
    throw new Error(`default-sources.json isn't in format ${DEFAULT_SOURCES_FORMAT}`);
  }
  const { sources } = value;
  if (!Array.isArray(sources)) {
    throw new Error("default-sources.json's sources are a list");
  }
  const names = new Set<string>();
  const libraries = new Set<string>();
  const entries = sources.map((source: unknown): DefaultSourceEntry => {
    if (!isRecord(source) || typeof source.name !== 'string') {
      throw new Error(`A default source needs a name: ${JSON.stringify(source)}`);
    }
    const { name, title, repo, ref, libraries: held, sha256 } = source;
    const problem = localNameProblem(name, names, []);
    if (problem !== undefined) {
      throw new Error(`The default source ${JSON.stringify(name)} can't have that name: ${problem}`);
    }
    names.add(name);
    if (!isText(title) || typeof repo !== 'string' || !REPO.test(repo)) {
      throw new Error(`The default source ${name} needs a title, and its repo as github.com/<owner>/<repo> or gitlab.com/<owner>/<repo>`);
    }
    if (typeof ref !== 'string' || parseVersionTag(ref)?.library !== undefined || parseVersionTag(ref) === undefined) {
      throw new Error(`The default source ${name}'s ref is the release tag a new workspace reads it at, such as v1.4.11, not ${JSON.stringify(ref)}`);
    }
    if (!Array.isArray(held) || held.length === 0 || !held.every((library) => typeof library === 'string' && LIBRARY.test(library))) {
      throw new Error(`The default source ${name} lists the libraries it holds by name, such as brickutils`);
    }
    for (const library of held as string[]) {
      if (libraries.has(library)) {
        throw new Error(`Two default sources hold the library ${library}`);
      }
      libraries.add(library);
    }
    if (sha256 !== undefined && (typeof sha256 !== 'string' || !SHA256.test(sha256))) {
      throw new Error(`The default source ${name}'s sha256 is its release's source archive's SHA-256, in lower-case hex`);
    }
    return { name, title, repo, ref, libraries: [...(held as string[])], ...(sha256 !== undefined && { sha256 }) };
  });
  return { format: DEFAULT_SOURCES_FORMAT, sources: entries };
}

/** The libraries `sources` hold, by name, sorted. */
export const defaultSourcesLibraries = (sources: readonly Pick<DefaultSourceEntry, 'libraries'>[]): string[] =>
  [...new Set(sources.flatMap(({ libraries }) => libraries))].sort();
