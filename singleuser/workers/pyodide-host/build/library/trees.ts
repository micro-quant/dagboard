// The listings of the default sources' trees, default-trees.json beside the app's
// default-sources.json: for each default source on GitHub, its repo's tree at the release tag it
// pins, as GitHub's REST API lists it, with the commit the tag names. The app's build gives them to
// the monoserver's worker, so a new workspace reads the default sources' files with no request to
// GitHub's API, which answers only 60 requests an hour from an address without an account, and
// checks each file against the SHA-1 its listing names. `npm run pin` writes a source's listing
// when it moves its tag, with the two requests the app would otherwise make on every first visit.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../../..', import.meta.url)).replace(/\/$/, '');

/** The listings of the default sources' trees, beside default-sources.json. */
export const DEFAULT_TREES_FILE = join(ROOT, 'singleuser', 'client', 'app', 'default-trees.json');

/** The format default-trees.json is in. */
export const DEFAULT_TREES_FORMAT = 'default-trees/1';

/** An entry of a listed tree, as GitHub's recursive listing names it: its path, git's mode, its SHA-1, and a file's size. */
export type DefaultTreeEntry = [path: string, mode: string, sha: string, size?: number];

/** A default source's tree at the tag it pins. */
export interface DefaultTree {
  /** The default source's name, as default-sources.json names it. */
  name: string;
  /** Its repo, such as github.com/micro-quant/brickutils. */
  repo: string;
  /** The tag it was listed at. */
  ref: string;
  /** The commit the tag names, its full SHA-1. */
  commit: string;
  /** Every entry of the commit's tree, its folders' and its files', in GitHub's order. */
  entries: DefaultTreeEntry[];
}

/** default-trees.json. */
export interface DefaultTreesFile {
  format: typeof DEFAULT_TREES_FORMAT;
  trees: DefaultTree[];
}

const SHA1 = /^[0-9a-f]{40}$/u;
const MODE = /^(0?40000|100644|100755|120000|160000)$/u;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** default-trees.json's contents, checked. Throws an Error that says what's wrong. */
export function parseDefaultTrees(value: unknown): DefaultTreesFile {
  if (!isRecord(value) || value.format !== DEFAULT_TREES_FORMAT || !Array.isArray(value.trees)) {
    throw new Error(`default-trees.json isn't in format ${DEFAULT_TREES_FORMAT}, with its trees in a list`);
  }
  const trees = value.trees.map((tree: unknown): DefaultTree => {
    if (!isRecord(tree) || typeof tree.name !== 'string' || typeof tree.repo !== 'string' || typeof tree.ref !== 'string') {
      throw new Error(`A listed tree names its default source, its repo and its ref: ${JSON.stringify(tree)?.slice(0, 200)}`);
    }
    const { name, repo, ref, commit, entries } = tree;
    if (typeof commit !== 'string' || !SHA1.test(commit) || !Array.isArray(entries)) {
      throw new Error(`The listed tree of ${name} names its commit's SHA-1 and lists its entries`);
    }
    return {
      name, repo, ref, commit,
      entries: entries.map((entry: unknown): DefaultTreeEntry => {
        if (!Array.isArray(entry) || entry.length < 3 || entry.length > 4) {
          throw new Error(`The listed tree of ${name} has an entry that isn't [path, mode, sha, size]: ${JSON.stringify(entry)}`);
        }
        const [path, mode, sha, size] = entry as unknown[];
        if (typeof path !== 'string' || path === '' || typeof mode !== 'string' || !MODE.test(mode) || typeof sha !== 'string' || !SHA1.test(sha)
          || (size !== undefined && (typeof size !== 'number' || !Number.isInteger(size) || size < 0))) {
          throw new Error(`The listed tree of ${name} has an entry that isn't [path, mode, sha, size]: ${JSON.stringify(entry)}`);
        }
        return size === undefined ? [path, mode, sha] : [path, mode, sha, size];
      }),
    };
  });
  return { format: DEFAULT_TREES_FORMAT, trees };
}

/** default-trees.json's listings, checked, or none where there's no such file. */
export function readDefaultTrees(file = DEFAULT_TREES_FILE): DefaultTree[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  return parseDefaultTrees(JSON.parse(text)).trees;
}

/** default-trees.json's text, in its layout: each entry on a line of its own, so a pin's change reads as the files it changed. */
export function formatDefaultTrees(trees: readonly DefaultTree[]): string {
  const tree = ({ entries, ...named }: DefaultTree) => {
    const head = JSON.stringify(named).slice(0, -1).replace(/","/g, '", "').replace(/":"/g, '": "').replace(/^\{/, '{ ');
    return `    ${head}, "entries": [\n${entries.map((entry) => `      ${JSON.stringify(entry)}`).join(',\n')}\n    ] }`;
  };
  return `{\n  "format": ${JSON.stringify(DEFAULT_TREES_FORMAT)},\n  "trees": [\n${trees.map(tree).join(',\n')}\n  ]\n}\n`;
}

/**
 * The listing of the tree of `repo`, on GitHub, at `ref`, from GitHub's REST API, asked with no
 * token: the commit the ref names, then the commit's tree, recursive. Rejects where GitHub has no
 * public repo or ref of that name, or lists the tree only in part.
 */
export async function fetchDefaultTree(
  { name, repo, ref }: Pick<DefaultTree, 'name' | 'repo' | 'ref'>, fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<DefaultTree> {
  const [host, owner, path, ...rest] = repo.split('/');
  if (host !== 'github.com' || owner === undefined || path === undefined || rest.length > 0) {
    throw new Error(`The default source ${name} is at ${repo}: only GitHub's trees are listed`);
  }
  const api = `https://api.github.com/repos/${owner}/${path}`;
  const answer = async (url: string, accept: string): Promise<Response> => {
    const response = await fetch(url, { headers: { Accept: accept } });
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status} ${response.statusText} for ${url}`.trimEnd());
    }
    return response;
  };
  const commit = (await (await answer(`${api}/commits/${ref.split('/').map(encodeURIComponent).join('/')}`, 'application/vnd.github.sha')).text()).trim();
  if (!SHA1.test(commit)) {
    throw new Error(`GitHub answered no commit for ${repo}'s ${ref}`);
  }
  const listing = await (await answer(`${api}/git/trees/${commit}?recursive=1`, 'application/json')).json() as {
    truncated?: boolean; tree?: { path?: unknown; mode?: unknown; sha?: unknown; size?: unknown }[];
  };
  if (listing.truncated !== false || !Array.isArray(listing.tree)) {
    throw new Error(`GitHub lists ${repo}'s tree at ${ref} only in part`);
  }
  return parseDefaultTrees({
    format: DEFAULT_TREES_FORMAT,
    trees: [{ name, repo, ref, commit, entries: listing.tree.map(({ path, mode, sha, size }) => (size === undefined ? [path, mode, sha] : [path, mode, sha, size])) }],
  }).trees[0]!;
}
