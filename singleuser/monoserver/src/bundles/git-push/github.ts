// GitHub's REST API, as a push writes to it: the workspace's files as one commit on the default
// branch, and the user's own commits on a branch of theirs.

import type { RepoPush } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { pathOf, type HostRoots } from '../git-hosts.ts';
import { base64, sha, type PushApi } from './api.ts';
import { textOf } from './blobs.ts';
import { changesOf, movedSince } from './changes.ts';
import type { BranchPush, Push } from './push.ts';

/** The file an empty repo's first commit holds. */
const FIRST = 'README.md';

/** The workspace's push to the repo's default branch on GitHub (pushRepo). */
export async function githubPush(api: PushApi, push: Push, roots: HostRoots): Promise<RepoPush> {
  const base = `${roots.githubApi}/repos/${api.repo.path}`;
  const { default_branch: branch } = await api.json<{ default_branch?: string }>('GET', base);
  if (!branch) {
    throw api.missingRepo();
  }
  const ref = `${base}/git/refs/heads/${pathOf(branch)}`;
  // GitHub answers 409 for an empty repo
  let head = (await api.json<{ object?: { sha?: string } } | undefined>('GET', `${base}/git/ref/heads/${pathOf(branch)}`, undefined, [404, 409]))?.object?.sha;
  let first = false;
  if (head === undefined) {
    const readme = push.files.get(FIRST) ?? new Uint8Array();
    const created = await api.json<{ commit?: { sha?: string } }>('PUT', `${base}/contents/${FIRST}`, { message: push.message, content: base64(readme), branch });
    head = sha(created.commit?.sha, api);
    first = true;
  }
  const { tree: { sha: treeSha } = {} } = await api.json<{ tree?: { sha?: string } }>('GET', `${base}/git/commits/${head}`);
  const tree = await api.json<{ truncated?: boolean; tree?: { path: string; type: string; sha: string }[] }>(
    'GET', `${base}/git/trees/${sha(treeSha, api)}?recursive=1`,
  );
  if (tree.truncated) {
    throw new RpcError(Code.RESOURCE_EXHAUSTED, `${api.name} has more files than GitHub lists at once, so the app can't push to it`);
  }
  const blobs = new Map((tree.tree ?? []).filter(({ type }) => type === 'blob').map(({ path, sha: blob }) => [path, blob]));
  const { put, removed } = await changesOf(push, blobs);
  if (put.length + removed.length === 0) {
    return first ? { kind: 'pushed', branch, commit: head, changed: 1 } : { kind: 'unchanged', branch, commit: head };
  }
  if (!first) {
    const moved = await movedSince(push, blobs, head, async (last) => {
      const compared = await api.json<{ commits?: { commit?: { message?: string } }[] } | undefined>('GET', `${base}/compare/${last}...${head}`, undefined, [404]);
      return (compared?.commits ?? []).map(({ commit: { message = '' } = {} }) => message);
    });
    if (moved) {
      return { kind: 'moved', branch, head, ...(push.last !== undefined && { last: push.last }), commits: moved };
    }
  }
  // Text goes in the tree as it is, and anything else as a blob of its own
  const entries: Record<string, unknown>[] = [];
  for (const [path, bytes] of put) {
    const content = textOf(bytes);
    if (content !== undefined) {
      entries.push({ path, mode: '100644', type: 'blob', content });
    } else {
      const blob = await api.json<{ sha?: string }>('POST', `${base}/git/blobs`, { content: base64(bytes), encoding: 'base64' });
      entries.push({ path, mode: '100644', type: 'blob', sha: sha(blob.sha, api) });
    }
  }
  entries.push(...removed.map((path) => ({ path, mode: '100644', type: 'blob', sha: null })));
  const made = await api.json<{ sha?: string }>('POST', `${base}/git/trees`, { base_tree: treeSha, tree: entries });
  const commit = await api.json<{ sha?: string }>('POST', `${base}/git/commits`, { message: push.message, tree: sha(made.sha, api), parents: [head] });
  // A ref that isn't a fast-forward any more, since the branch moved meanwhile, is refused with 422,
  // and so is one that a branch protection rule or a ruleset refuses, where the branch is still at the head
  const updated = await api.answer('PATCH', ref, { sha: sha(commit.sha, api), force: false }, [422]);
  if (updated.status === 422) {
    const now = await api.json<{ object?: { sha?: string } } | undefined>('GET', `${base}/git/ref/heads/${pathOf(branch)}`, undefined, [404, 409]);
    throw now?.object?.sha === head ? await api.refusedRef(branch, updated) : api.movedMeanwhile(branch);
  }
  return { kind: 'pushed', branch, commit: sha(commit.sha, api), changed: put.length + removed.length + (first ? 1 : 0) };
}

/** The user's commits' push to a branch on GitHub (pushBranch). */
export async function githubBranch(api: PushApi, push: BranchPush, roots: HostRoots): Promise<string> {
  const base = `${roots.githubApi}/repos/${api.repo.path}`;
  await api.json<unknown>('GET', base);
  // GitHub answers 404 or 422 for a commit the repo hasn't, and 409 for an empty repo
  const start = await api.json<{ tree?: { sha?: string } } | undefined>('GET', `${base}/git/commits/${push.base}`, undefined, [404, 409, 422]);
  if (start === undefined) {
    throw api.missingBase(push.base);
  }
  let tree = sha(start.tree?.sha, api);
  let head = push.base;
  for (const commit of push.commits) {
    const entries: Record<string, unknown>[] = [];
    for (const [path, file] of [...commit.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (file === null) {
        entries.push({ path, mode: '100644', type: 'blob', sha: null });
      } else {
        const blob = await api.json<{ sha?: string }>('POST', `${base}/git/blobs`, { content: base64(file.bytes), encoding: 'base64' });
        entries.push({ path, mode: file.mode, type: 'blob', sha: sha(blob.sha, api) });
      }
    }
    const made = sha((await api.json<{ sha?: string }>('POST', `${base}/git/trees`, { base_tree: tree, tree: entries })).sha, api);
    if (made !== commit.tree) {
      throw new RpcError(Code.UNAVAILABLE, `GitHub built the tree ${made} for ${api.name}, not your commit's ${commit.tree}, so nothing was published`);
    }
    // In whole seconds, as git keeps it, so that GitHub builds the commit as the app did
    const signature = { ...push.author, date: new Date(Math.floor(commit.time.getTime() / 1000) * 1000).toISOString() };
    const pushed = await api.json<{ sha?: string }>('POST', `${base}/git/commits`, {
      message: commit.message, tree: made, parents: [head], author: signature, committer: signature,
    });
    head = sha(pushed.sha, api);
    tree = made;
  }
  const ref = `heads/${push.branch}`;
  const refAt = async () => (await api.json<{ object?: { sha?: string } } | undefined>('GET', `${base}/git/ref/${pathOf(ref)}`, undefined, [404]))?.object?.sha;
  const at = await refAt();
  // GitHub answers 422 for a ref made meanwhile, or one that isn't a fast-forward, and for one that
  // a branch protection rule or a ruleset refuses, which leaves the branch where it was
  if (at === undefined) {
    const made = await api.answer('POST', `${base}/git/refs`, { ref: `refs/${ref}`, sha: head }, [422]);
    if (made.status === 422) {
      throw (await refAt()) === undefined ? await api.refusedRef(push.branch, made) : api.movedMeanwhile(push.branch);
    }
  } else if (at !== head) {
    const updated = await api.answer('PATCH', `${base}/git/refs/${pathOf(ref)}`, { sha: head, force: false }, [422]);
    if (updated.status === 422) {
      throw (await refAt()) === push.base ? await api.refusedRef(push.branch, updated) : api.otherCommits(push.branch);
    }
  }
  return head;
}
