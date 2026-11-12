// A fake GitHub for the tests and the Node harness: repos whose commits hold files, with tags that
// name commits, answered through GitHub's REST API and raw files as the git sources' reader asks for
// them. A private repo answers only a request with the token it accepts, as missing otherwise,
// refuses another token unless it's one GitHub takes that can't see the repo, and gives its files
// through the contents API, as GitHub does.

import { createHash } from 'node:crypto';
import type { Fetch, HostRoots } from '../../src/bundles/git-hosts.ts';

export const GITHUB_ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };

/** A repo of the fake GitHub: its commits' files and messages, its tags and its default branch. */
export interface FakeRepo {
  commits: Record<string, { files: Map<string, Uint8Array>; message?: string; parent?: string }>;
  tags: Record<string, string>;
  branch?: { name: string; commit: string };
  /** The token that reads it, for a private repo. Default: none, so it's public. */
  token?: string;
  /**
   * Tokens GitHub takes that can't see the private repo, as one for an organization that waits on
   * the organization's approval, which it answers as it answers a repo that isn't there.
   */
  blind?: string[];
}

const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** A commit's sha made from a name, so a test names commits by what they are. */
export const commitOf = (name: string): string => createHash('sha1').update(name).digest('hex');

/** The fake GitHub over `repos`, by `owner/name`, at `roots`, and the requests it answered, with the token each sent. */
export function fakeGitHub(repos: Record<string, FakeRepo>, roots: HostRoots = GITHUB_ROOTS) {
  const asked: { url: string; token?: string }[] = [];
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  const missing = () => new Response('{"message":"Not Found"}', { status: 404 });
  const bytes = (data: Uint8Array) => new Response(data.slice(), { headers: { 'Content-Length': String(data.length) } });
  const fetch: Fetch = async (url, init) => {
    const token = init?.headers?.Authorization?.replace(/^Bearer /, '');
    asked.push({ url, ...(token !== undefined && { token }) });
    for (const [name, repo] of Object.entries(repos)) {
      const visible = repo.token === undefined || token === repo.token;
      if (token !== undefined && repo.token !== undefined && token !== repo.token && !repo.blind?.includes(token) && url.toLowerCase().includes(`/${name.toLowerCase()}`)) {
        return new Response('{"message":"Bad credentials"}', { status: 401 });
      }
      const raw = `${roots.githubRaw}/${name}/`;
      if (url.toLowerCase().startsWith(raw.toLowerCase())) {
        const [commit, ...path] = url.slice(raw.length).split('/');
        const file = repo.token === undefined ? repo.commits[commit!]?.files.get(decodeURIComponent(path.join('/'))) : undefined;
        return file === undefined ? missing() : bytes(file);
      }
      const api = `${roots.githubApi}/repos/${name}`;
      if (!url.toLowerCase().startsWith(api.toLowerCase())) continue;
      if (!visible) return missing();
      const rest = url.slice(api.length);
      const branch = repo.branch ?? { name: 'main', commit: Object.keys(repo.commits).at(-1)! };
      if (rest === '') return json({ default_branch: branch.name });
      if (rest === '/tags?per_page=100') return json(Object.entries(repo.tags).map(([tag, commit]) => ({ name: tag, commit: { sha: commit } })));
      if (rest.startsWith('/commits/')) {
        const ref = decodeURIComponent(rest.slice('/commits/'.length));
        const commit = ref === branch.name ? branch.commit : repo.tags[ref] ?? (ref in repo.commits ? ref : undefined);
        return commit === undefined ? new Response('{"message":"No commit found for SHA"}', { status: 422 }) : new Response(commit);
      }
      const compare = /^\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(rest);
      if (compare !== null) {
        const messages: string[] = [];
        for (let at: string | undefined = compare[2]; at !== undefined && at !== compare[1]; at = repo.commits[at]?.parent) {
          messages.unshift(repo.commits[at]?.message ?? at);
        }
        return json({ commits: messages.map((message) => ({ commit: { message } })) });
      }
      const tree = /^\/git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(rest);
      if (tree !== null) {
        const files = repo.commits[tree[1]!]?.files;
        return files === undefined
          ? missing()
          : json({ truncated: false, tree: [...files].map(([path, data]) => ({ path, type: 'blob', size: data.length, mode: '100644', sha: blobSha(data) })) });
      }
      const contents = /^\/contents\/(.+)\?ref=([0-9a-f]{40})$/.exec(rest);
      if (contents !== null && init?.headers?.Accept === 'application/vnd.github.raw+json') {
        const file = repo.commits[contents[2]!]?.files.get(decodeURIComponent(contents[1]!));
        return file === undefined ? missing() : bytes(file);
      }
      return missing();
    }
    return missing();
  };
  return { fetch, asked, git: { fetch, roots } };
}
