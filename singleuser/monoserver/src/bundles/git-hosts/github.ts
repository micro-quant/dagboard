// GitHub's REST API, as the app reads a repo through it and reads its refusals of a push.
//
// A tree takes 2 API requests, or 3 for the default branch: the commit, as its sha alone, and the
// tree, recursive, with each file's size. A public repo's files come from raw.githubusercontent.com,
// which counts no API request; a private repo's come through the API, which takes the token, since
// raw.githubusercontent.com takes no token from the browser. An update's commit messages take one
// more, a comparison. Without an account, GitHub allows 60 API requests an hour per IP address.
//
// A library's versions take 3 more: the repo, for its default branch, that branch's commit, and
// the newest 100 tags, each with its commit.
//
// A tree the app's build already lists, as it lists each default source's at the release tag it
// pins (githubListedTree), takes no API request: its listing names the commit and every file's
// SHA-1, so only the files are read, from raw.githubusercontent.com, or through the API with a token.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { Host } from './host.ts';
import { pathOf, type HostRoots } from './roots.ts';
import { entriesOf, fileOf, listedEntries, tagsOf, type GitTree, type Listed, type ListedTree, type RepoVersions } from './trees.ts';

/** The API's URL of the host's repo. */
export const githubRepoApi = (host: Host, roots: HostRoots): string => `${roots.githubApi}/repos/${host.repo.path}`;

/** The repo's tree at `ref`, or its default branch, as readTree() answers it. */
export async function githubTree(host: Host, ref: string | undefined, roots: HostRoots): Promise<GitTree> {
  const api = githubRepoApi(host, roots);
  const name = ref ?? (await host.json<{ default_branch?: string }>(api, host.missingRepo)).default_branch;
  if (!name) {
    throw host.missingRepo();
  }
  // Only the commit's sha, as text
  const commit = (await host.text(`${api}/commits/${pathOf(name)}`, host.missingRef(name), { Accept: 'application/vnd.github.sha' })).trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new RpcError(Code.UNAVAILABLE, `${host.name} answered ${JSON.stringify(commit.slice(0, 80))} for the commit of ${name}`);
  }
  // The answer's own sha is the one asked for, the commit's, not its root tree's, so the listing
  // names no SHA-1 of the root tree: its folders' SHA-1s, and its files', are what the reader checks
  const tree = await host.json<{ truncated?: boolean; tree?: { path: string; type: string; size?: number; mode?: string; sha?: string }[] }>(
    `${api}/git/trees/${commit}?recursive=1`, host.missingRef(name),
  );
  if (tree.truncated) {
    throw new RpcError(Code.RESOURCE_EXHAUSTED, `${host.name} has more files than GitHub lists at once, so the app can't read it`);
  }
  return listingTree(host, roots, name, commit, tree.tree ?? []);
}

/**
 * The repo's tree at a commit the app's build listed, `listed`, as githubTree() answers it, with
 * no API request: its files are read as githubTree()'s are.
 */
export function githubListedTree(host: Host, listed: ListedTree, roots: HostRoots): GitTree {
  return listingTree(host, roots, listed.ref, listed.commit, listedEntries(listed));
}

// A tree from GitHub's recursive listing of the commit `commit`, whose files are read by commit
function listingTree(host: Host, roots: HostRoots, name: string, commit: string, listed: Listed[]): GitTree {
  const api = githubRepoApi(host, roots);
  return {
    ref: name, commit,
    files: listed.filter(({ type }) => type === 'blob').map((file) => fileOf(file)),
    entries: entriesOf(listed),
    // A private repo's files come through the API, which takes the token, raw
    read: (path, limit) => (host.token === undefined
      ? host.bytes(`${roots.githubRaw}/${host.repo.path}/${commit}/${pathOf(path)}`, host.missingFile(path), limit)
      : host.bytes(`${api}/contents/${pathOf(path)}?ref=${commit}`, host.missingFile(path), limit, { Accept: 'application/vnd.github.raw+json' })),
    commitsSince: async (base) => {
      const { commits } = await host.json<{ commits?: { commit?: { message?: string } }[] }>(`${api}/compare/${base}...${commit}`, host.missingRef(base));
      return (commits ?? []).map(({ commit: { message = '' } = {} }) => message);
    },
  };
}

/** Whether the host's token may push to the branch `ref`: where the repo's `permissions.push` says so, and the branch is there. */
export async function githubMayPush(host: Host, ref: string, roots: HostRoots): Promise<boolean> {
  const api = githubRepoApi(host, roots);
  const { permissions } = await host.json<{ permissions?: { push?: boolean } }>(api, host.missingRepo);
  return permissions?.push === true && (await host.has(`${api}/branches/${pathOf(ref)}`));
}

/** The repo's newest 100 tags and its default branch's head, as readVersions() answers them. */
export async function githubVersions(host: Host, roots: HostRoots): Promise<RepoVersions> {
  const api = githubRepoApi(host, roots);
  const branch = (await host.json<{ default_branch?: string }>(api, host.missingRepo)).default_branch;
  if (!branch) {
    throw host.missingRepo();
  }
  const [head, tags] = await Promise.all([
    host.text(`${api}/commits/${pathOf(branch)}`, host.missingRef(branch), { Accept: 'application/vnd.github.sha' }),
    host.json<{ name?: string; commit?: { sha?: string } }[]>(`${api}/tags?per_page=100`, host.missingRepo),
  ]);
  return { head: { branch, commit: host.commitOf(head.trim(), branch) }, tags: tagsOf(tags.map(({ name, commit }) => ({ name, commit: commit?.sha }))) };
}

/**
 * Why GitHub refused to let the user's token write the repo at `path`, and which setting to
 * change, from GitHub's answer to the write, when there is one. GitHub's message says
 * whose token it refused: dagboard.ai's app, which reaches only the repos it's installed
 * on, or a fine-grained token, which a public repo answers to reads it wasn't given, so the push
 * gets as far as its first write. A classic token's answers list its scopes. Any write a push
 * makes needs Contents to be Read and write, and a browser can't read the header that names the
 * permission, X-Accepted-GitHub-Permissions, which GitHub doesn't expose to other origins.
 */
export async function githubCantWrite(path: string, response?: Response): Promise<string> {
  const name = `github.com/${path}`;
  const owner = path.split('/')[0];
  let said = '';
  try {
    said = String(((await response?.json()) as { message?: unknown } | undefined)?.message ?? '');
  } catch {
    // An answer with no JSON says nothing more
  }
  if (said.includes('by integration')) {
    return `dagboard.ai's GitHub app can't write to ${name}: it reaches only the repos it's installed on. Add this repo to them with Choose them on GitHub, then try again.`;
  }
  const scopes = said.includes('by personal access token') ? null : response?.headers.get('X-OAuth-Scopes') ?? null;
  if (scopes !== null) {
    return scopes.split(',').some((scope) => scope.trim() === 'repo')
      ? `Your token has the repo scope, but your GitHub account can't write to ${name}: ask ${owner} to give you write access to it.`
      : `Your classic token can't write to ${name}: give it the repo scope at https://github.com/settings/tokens, or the public_repo scope for a public repo.`;
  }
  return `Your token can't write to ${name}. Edit it on GitHub at https://github.com/settings/personal-access-tokens: under Repository access, choose All repositories or select this repo, and under Repository permissions, set Contents to Read and write. Its Resource owner must be ${owner}, and if that's an organization, it may have to approve the token first.`;
}

/**
 * Why GitHub refused to move, or make, the branch `branch` of the repo at `path`, from its 422
 * answer, where the branch is still where the push found it, so it didn't move meanwhile: a branch
 * protection rule or a ruleset, such as one that takes changes through pull requests alone, or
 * that waits for required status checks, which GitHub's message names.
 */
export async function githubRefusedRef(path: string, branch: string, response: Response): Promise<string> {
  let said = '';
  try {
    said = String(((await response.json()) as { message?: unknown } | undefined)?.message ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  } catch {
    // An answer with no JSON says nothing more
  }
  return `GitHub refused to move the branch ${branch} of github.com/${path}${said === '' ? '' : ` ("${said}")`}: a branch protection rule or a ruleset may protect it. Push to another branch, or ask the repo's admins to let you push to this one.`;
}
