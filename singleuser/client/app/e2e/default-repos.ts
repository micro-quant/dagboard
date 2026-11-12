// The default sources' repos on a fake GitHub, for a release that has default sources: the
// libraries' frozen copy in this tree, laid out as their repos are, brickutils' library at its top
// and the samples' Python library in py/, its R library in r/ and its dagboards in dagboards/,
// each at one commit, which the release tag default-sources.json names, answered as GitHub's REST
// API and raw files answer any origin.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FakeAnswer } from './fixtures.ts';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const USERLIBS = join(ROOT, 'userlibs');

/** GitHub's API and its raw files, which the default sources are read from. */
const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';

// The files under a folder, by their paths from it, under `to`, without tools' files
function filesOf(folder: string, to: string): [string, Buffer][] {
  return readdirSync(folder).sort().filter((name) => !name.startsWith('.') && name !== '__pycache__' && !name.endsWith('.egg-info')).flatMap((name) => {
    const path = join(folder, name);
    const at = to === '' ? name : `${to}/${name}`;
    return statSync(path).isDirectory() ? filesOf(path, at) : [[at, readFileSync(path)] as [string, Buffer]];
  });
}

const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

interface Repo {
  tag: string;
  commit: string;
  files: Map<string, Buffer>;
}

// The default sources' repos, by `owner/name`, made once
let made: Map<string, Repo> | undefined;
function repos(): Map<string, Repo> {
  if (made === undefined) {
    const { sources } = JSON.parse(readFileSync(join(ROOT, 'singleuser', 'client', 'app', 'default-sources.json'), 'utf8')) as { sources: { name: string; repo: string; ref: string }[] };
    const layouts: Record<string, () => [string, Buffer][]> = {
      brickutils: () => filesOf(join(USERLIBS, 'py', 'brickutils'), ''),
      examples: () => [...filesOf(join(USERLIBS, 'examples', 'py'), 'py'), ...filesOf(join(USERLIBS, 'examples', 'r'), 'r'), ...filesOf(join(USERLIBS, 'dagboards'), 'dagboards')],
    };
    made = new Map(sources.filter(({ name }) => layouts[name] !== undefined).map(({ name, repo, ref }) => [
      repo.slice('github.com/'.length).toLowerCase(),
      { tag: ref, commit: createHash('sha1').update(`${name} ${ref}`).digest('hex'), files: new Map(layouts[name]!()) },
    ]));
  }
  return made;
}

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
    if (path !== at && !path.startsWith(`${at}/`)) continue;
    if (request.method === 'OPTIONS') {
      return { status: 204, headers: CORS, body: '' };
    }
    if (url.origin === RAW) {
      const bytes = files.get(decodeURIComponent(url.pathname.slice(at.length + 1)));
      return bytes === undefined ? { status: 404, headers: CORS, body: '404: Not Found' } : { headers: CORS, body: bytes };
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
