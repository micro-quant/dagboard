// GitLab's REST API, as the app reads a project through it and reads its refusals of a push.
//
// A tree takes as many API requests as GitHub's, and a request per 100 files of the tree, and its
// files come from the API too, with the token for a private project. An update's commit messages
// take one more, a comparison, and a library's versions 3 more: the project, for its default
// branch, that branch's commit, and the newest 100 tags. Without an account, GitLab allows 500
// requests a minute.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { Host } from './host.ts';
import type { HostRoots } from './roots.ts';
import { entriesOf, fileOf, tagsOf, type GitTree, type Listed, type RepoVersions } from './trees.ts';

/** GitLab's Developer role, the least that may push to a branch that isn't protected, which decides where a branch doesn't say. */
const GITLAB_DEVELOPER = 30;

/** The API's URL of the host's project, whose path GitLab takes percent-encoded as one part. */
export const gitlabProjectApi = (host: Host, roots: HostRoots): string => `${roots.gitlabApi}/projects/${encodeURIComponent(host.repo.path)}`;

/** The project's tree at `ref`, or its default branch, as readTree() answers it. */
export async function gitlabTree(host: Host, ref: string | undefined, roots: HostRoots): Promise<GitTree> {
  const api = gitlabProjectApi(host, roots);
  const name = ref ?? gitlabDefaultBranch(host, await host.json<GitLabProject>(api, host.missingRepo));
  const { id: commit } = await host.json<{ id?: string }>(`${api}/repository/commits/${encodeURIComponent(name)}`, host.missingRef(name)).catch(
    async (error: unknown) => {
      // GitLab answers an empty project's every ref as one it hasn't, which only the project tells apart
      if (ref !== undefined && error instanceof RpcError && error.code === Code.NOT_FOUND && (await gitlabEmpty(host, api))) {
        throw host.emptyRepo();
      }
      throw error;
    },
  );
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new RpcError(Code.UNAVAILABLE, `${host.name} answered no commit for ${name}`);
  }
  const listed: Listed[] = [];
  // The tree comes 100 files a page, each page naming the next one
  for (let page: string | null = '1'; page; ) {
    const { body, next }: { body: { path: string; type: string; mode?: string; id?: string }[]; next: string | null } = await host.page(
      `${api}/repository/tree?ref=${commit}&recursive=true&per_page=100&page=${page}`, host.missingRef(name),
    );
    listed.push(...body.map(({ path, type, mode, id }) => ({ path, type, mode, sha: id })));
    page = next;
  }
  return {
    ref: name, commit, files: listed.filter(({ type }) => type === 'blob').map((file) => fileOf(file)), entries: entriesOf(listed),
    read: (path, limit) => host.bytes(`${api}/repository/files/${encodeURIComponent(path)}/raw?ref=${commit}`, host.missingFile(path), limit),
    commitsSince: async (base) => {
      const { commits } = await host.json<{ commits?: { message?: string }[] }>(`${api}/repository/compare?from=${base}&to=${commit}`, host.missingRef(base));
      return (commits ?? []).map(({ message = '' }) => message);
    },
  };
}

/**
 * Whether the host's token may push to the branch `ref`: where the branch's `can_push` says so,
 * and where it doesn't say, where the project's or its group's access level is Developer or above.
 */
export async function gitlabMayPush(host: Host, ref: string, roots: HostRoots): Promise<boolean> {
  const api = gitlabProjectApi(host, roots);
  type Access = { access_level?: number } | null;
  const { permissions } = await host.json<{ permissions?: { project_access?: Access; group_access?: Access } }>(api, host.missingRepo);
  const level = Math.max(permissions?.project_access?.access_level ?? 0, permissions?.group_access?.access_level ?? 0);
  if (level < GITLAB_DEVELOPER) {
    return false;
  }
  const branch = await host.json<{ can_push?: unknown }>(`${api}/repository/branches/${encodeURIComponent(ref)}`, () => new RpcError(Code.NOT_FOUND, ref));
  return typeof branch.can_push === 'boolean' ? branch.can_push : true;
}

/** The project's newest 100 tags and its default branch's head, as readVersions() answers them. */
export async function gitlabVersions(host: Host, roots: HostRoots): Promise<RepoVersions> {
  const api = gitlabProjectApi(host, roots);
  const branch = gitlabDefaultBranch(host, await host.json<GitLabProject>(api, host.missingRepo));
  const [{ id: head }, tags] = await Promise.all([
    host.json<{ id?: string }>(`${api}/repository/commits/${encodeURIComponent(branch)}`, host.missingRef(branch)),
    host.json<{ name?: string; commit?: { id?: string } }[]>(`${api}/repository/tags?per_page=100`, host.missingRepo),
  ]);
  return { head: { branch, commit: host.commitOf(head, branch) }, tags: tagsOf(tags.map(({ name, commit }) => ({ name, commit: commit?.id }))) };
}

/**
 * What the app reads of a GitLab project. Asked without a token, GitLab leaves out empty_repo, and
 * an empty project's default branch is null; asked with one, empty_repo says it.
 */
export interface GitLabProject {
  default_branch?: string | null;
  empty_repo?: boolean;
}

/**
 * Whether a project GitLab answered is empty: as empty_repo says where GitLab gives it, else as its
 * default branch is missing, which only an empty project's is.
 */
export const gitlabProjectEmpty = ({ default_branch: branch, empty_repo: empty }: GitLabProject): boolean =>
  typeof empty === 'boolean' ? empty : !branch;

/** A GitLab project's default branch, refusing an empty project as empty, and one with no branch as missing. */
export function gitlabDefaultBranch(host: Host, project: GitLabProject): string {
  if (gitlabProjectEmpty(project)) {
    throw host.emptyRepo();
  }
  if (!project.default_branch) {
    throw host.missingRepo();
  }
  return project.default_branch;
}

// Whether GitLab says the project is empty, or false where it doesn't answer, as for a private one
async function gitlabEmpty(host: Host, api: string): Promise<boolean> {
  try {
    return gitlabProjectEmpty(await host.json<GitLabProject>(api, host.missingRepo));
  } catch {
    return false;
  }
}

/**
 * Why GitLab refused to let the user's token write the project at `path`, where its 403 answer says
 * the branch is protected, or undefined for any other refusal. GitLab protects a project's default
 * branch for Maintainers alone, unless its rule allows Developers, so a Developer, who may push
 * to other branches, is refused there with "You are not allowed to push into this branch".
 */
export async function gitlabProtected(path: string, response?: Response): Promise<string | undefined> {
  let said = '';
  try {
    said = JSON.stringify(((await response?.clone().json()) as { message?: unknown } | undefined)?.message ?? '');
  } catch {
    // An answer with no JSON says nothing more
  }
  return /not allowed to push into this branch/i.test(said)
    ? `The branch is protected in gitlab.com/${path}, and your role may not push to it: ask a Maintainer to allow Developers to push to it, or use another branch.`
    : undefined;
}
