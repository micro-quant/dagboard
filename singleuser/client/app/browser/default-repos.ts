// The default sources' repos on a fake GitHub: the default library's pinned releases, each repo
// as its release's archive holds it (@microquant/pyodide-host/library, defaultSourceRepos),
// brickutils' library at its top and the samples' Python library in py/, its R library in r/ and
// its dagboards in dagboards/, with each Python library's description in .dagboard/libraries/,
// as the libraries' release scripts commit it, each at one commit, which the release tag
// default-sources.json names, answered as GitHub's REST API and raw files answer any origin. The
// repos' other commits have no files, so the listings of the published releases' trees that the
// app's build gives the worker, default-trees.json, find none of theirs here, and the worker reads
// these through the API.
import { createHash } from 'node:crypto';
import { defaultSourceRepos, readPins } from '@microquant/pyodide-host/library';
import { NOT_FAKED, serveFakeHosts, type FakeAnswer, type ServedHosts } from './fake-hosts.ts';

/** GitHub's API and its raw files, which the default sources are read from. */
const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';

const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

interface Repo {
  tag: string;
  commit: string;
  files: Map<string, Uint8Array>;
}

// The default sources' repos, by `owner/name`, made once
let made: Map<string, Repo> | undefined;
function repos(): Map<string, Repo> {
  if (made === undefined) {
    const files = defaultSourceRepos();
    made = new Map(readPins().map(({ name, repo, ref }) => [
      repo.slice('github.com/'.length).toLowerCase(),
      { tag: ref, commit: createHash('sha1').update(`${name} ${ref}`).digest('hex'), files: files.get(name)! },
    ]));
  }
  return made;
}

/** Reads the default sources' repos, describing their libraries the first time: the browser tests' global setup does it once, before the tests run. */
export const readDefaultRepos = (): void => void repos();

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, accept, content-type' };
const json = (value: unknown, status = 200): FakeAnswer => ({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(value) });

/**
 * The fake GitHub's answer to a request of the default sources' repos, or undefined for a request
 * of another repo or host.
 */
export function defaultReposAnswer(url: URL, request: { method?: string }): FakeAnswer | undefined {
  if (url.origin !== API && url.origin !== RAW) {
    return undefined;
  }
  for (const [name, { tag, commit, files }] of repos()) {
    // Only the default repos' own requests, preflights included: another repo's, such as one a
    // test keeps the workspace in and writes to, gets the test's own answer, with the methods it allows
    const at = url.origin === RAW ? `/${name}/${commit}` : `/repos/${name}`;
    const path = url.pathname.toLowerCase();
    if (url.origin === RAW && path.startsWith(`/${name}/`) && !path.startsWith(`${at}/`) && request.method !== 'OPTIONS') {
      return { status: 404, headers: CORS, body: '404: Not Found' };
    }
    if (path !== at && !path.startsWith(`${at}/`)) continue;
    if (request.method === 'OPTIONS') {
      return { status: 204, headers: CORS, body: '' };
    }
    if (url.origin === RAW) {
      const bytes = files.get(decodeURIComponent(url.pathname.slice(at.length + 1)));
      return bytes === undefined ? { status: 404, headers: CORS, body: '404: Not Found' } : { headers: CORS, body: Buffer.from(bytes) };
    }
    const rest = `${url.pathname.slice(at.length)}${url.search}`;
    if (rest === '') return json({ default_branch: 'main' });
    if (rest === `/commits/${tag}` || rest === `/commits/${commit}` || rest === '/commits/main') return { headers: CORS, body: commit };
    if (rest === '/tags?per_page=100') return json([{ name: tag, commit: { sha: commit } }]);
    if (rest === `/git/trees/${commit}?recursive=1`) {
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', mode: '100644', sha: blobSha(bytes), size: bytes.length })) });
    }
    return json({ message: 'Not Found' }, 404);
  }
  return undefined;
}

/**
 * Serves the fake GitHub's copy of the default sources' repos for a context made with the options
 * it gives, as a check of the app outside the browser tests needs: a new workspace reads them.
 */
export const serveDefaultRepos = (): Promise<ServedHosts> => serveFakeHosts([API, RAW], (url, request) => defaultReposAnswer(url, request) ?? NOT_FAKED);
