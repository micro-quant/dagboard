// The versions of the git libraries a dagboard uses, which Replace brick… offers its bricks
// at: their tags and their default branch's head, as each host has them. They're checked as the
// dagboard enters edit mode, once per repo for the editing session, which keeps them, and never
// while it's only viewed, since the hosts allow 60 requests an hour without an account, and a
// check takes 3. A check the host refuses, such as once those are used up, isn't tried again
// before the next session.
import { useEffect } from 'react';
import type { WorkspaceSources } from '@microquant/api-core';
import { gitReference, type GitVersions } from '@microquant/contracts/sources';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import {
  queryOptions,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import useLayoutStore from '../hooks/useLayoutStore.ts';

const GIT_VERSIONS = 'git-versions';

const gitVersionsQuery = (sources: WorkspaceSources, repo: string) =>
  queryOptions<GitVersions>({
    queryKey: [GIT_VERSIONS, repo.toLowerCase()],
    queryFn: () => sources.gitVersions!(repo),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

/** The git libraries the function nodes of `nodesById` use, by repo, in lower case, sorted. */
export function gitRepos(
  nodesById: Readonly<Record<number, NodeType>>
): string[] {
  const repos = new Set<string>();
  Object.values(nodesById).forEach((node) => {
    const git =
      node.type === 'function' ? gitReference(node.functionId) : undefined;
    if (git !== undefined) repos.add(git.repo.toLowerCase());
  });
  return [...repos].sort();
}

// Whether the dagboard is in edit mode, where the backend can check a git library's versions
function useChecking(): { sources?: WorkspaceSources; editing: boolean } {
  const { workspaceSources } = useBackend();
  const editing = useLayoutStore((s) => s.dashboardEditMode !== undefined);
  return {
    ...(workspaceSources?.gitVersions !== undefined && {
      sources: workspaceSources,
    }),
    editing,
  };
}

/**
 * Checks the versions of `repos`, the git libraries the dagboard uses, as it enters edit mode,
 * and forgets them as it leaves it, so the next editing session checks again: those checked, by
 * repo, in lower case, which a failed check leaves out.
 */
export function useGitVersionsCheck(repos: string[]): Map<string, GitVersions> {
  const { sources, editing } = useChecking();
  const client = useQueryClient();
  const checked = useQueries({
    queries:
      sources && editing
        ? repos.map((repo) => gitVersionsQuery(sources, repo))
        : [],
  });
  useEffect(() => {
    if (!editing) client.removeQueries({ queryKey: [GIT_VERSIONS] });
  }, [editing, client]);
  return new Map(
    checked.flatMap(({ data }, i) =>
      data === undefined ? [] : [[repos[i]!.toLowerCase(), data] as const]
    )
  );
}

/**
 * The versions of `repo`, a git library, which this editing session checked or now checks, or
 * none outside edit mode, or where the backend has no git sources, as studio's hasn't.
 */
export function useGitVersions(repo: string | undefined) {
  const { sources, editing } = useChecking();
  return useQuery({
    ...gitVersionsQuery(sources!, repo ?? ''),
    enabled: sources !== undefined && editing && repo !== undefined,
  });
}

/**
 * Keeps a commit the user just made on a git library, `commit` on top of `parent`, in this editing
 * session's check of the library's versions, as one of their own with the repo's commit it starts
 * on, so what the dagboard shows of the library, such as the libraries banner, names it as theirs
 * without asking the host again. A library not checked yet is left to its check.
 */
export function useKeepLocalCommit() {
  const client = useQueryClient();
  return (repo: string, commit: string, parent: string) =>
    client.setQueryData<GitVersions>(
      [GIT_VERSIONS, repo.toLowerCase()],
      (versions) => {
        if (versions === undefined) return undefined;
        const local = versions.local ?? [];
        // The fork's base: the parent's, where the parent is the user's own too
        const base = local.includes(parent)
          ? versions.bases?.[parent]
          : parent;
        return {
          ...versions,
          local: [...local.filter((kept) => kept !== commit), commit],
          ...(base !== undefined && {
            bases: { ...versions.bases, [commit]: base },
          }),
        };
      }
    );
}
