// GitLab's REST API, as a push writes to it: the workspace's files as one commit on the default
// branch, and the user's own commits on a branch of theirs.

import type { RepoPush } from '@microquant/contracts/bundles';
import type { HostRoots } from '../git-hosts.ts';
import { base64, sha, type PushApi } from './api.ts';
import { blobSha, textOf } from './blobs.ts';
import { changesOf, movedSince } from './changes.ts';
import type { BranchCommit, BranchPush, Push } from './push.ts';

/** The workspace's push to the project's default branch on GitLab (pushRepo). */
export async function gitlabPush(api: PushApi, push: Push, roots: HostRoots): Promise<RepoPush> {
  const project = `${roots.gitlabApi}/projects/${encodeURIComponent(api.repo.path)}`;
  const { default_branch: named, empty_repo: empty } = await api.json<{ default_branch?: string | null; empty_repo?: boolean }>('GET', project);
  const branch = named || 'main';
  const head = empty
    ? undefined
    : (await api.json<{ commit?: { id?: string } } | undefined>('GET', `${project}/repository/branches/${encodeURIComponent(branch)}`, undefined, [404]))?.commit?.id;
  const blobs = head === undefined ? new Map<string, string>() : await blobsAt(api, project, head);
  const { put, removed } = await changesOf(push, blobs);
  if (head !== undefined && put.length + removed.length === 0) {
    return { kind: 'unchanged', branch, commit: head };
  }
  if (head !== undefined) {
    const moved = await movedSince(push, blobs, head, async (last) => {
      const compared = await api.json<{ commits?: { message?: string }[] } | undefined>(
        'GET', `${project}/repository/compare?from=${last}&to=${head}`, undefined, [404],
      );
      return (compared?.commits ?? []).map(({ message = '' }) => message);
    });
    if (moved) {
      return { kind: 'moved', branch, head, ...(push.last !== undefined && { last: push.last }), commits: moved };
    }
  }
  const actions = [
    ...put.map(([path, bytes]) => {
      const text = textOf(bytes);
      return {
        action: blobs.has(path) ? 'update' : 'create', file_path: path,
        ...(text === undefined ? { content: base64(bytes), encoding: 'base64' } : { content: text, encoding: 'text' }),
      };
    }),
    ...removed.map((path) => ({ action: 'delete', file_path: path })),
  ];
  // GitLab answers 400 for an action that no longer fits the branch, such as a file created meanwhile
  const commit = await api.json<{ id?: string } | undefined>(
    'POST', `${project}/repository/commits`, { branch, commit_message: push.message, actions }, [400],
  );
  if (commit === undefined) {
    throw api.movedMeanwhile(branch);
  }
  return { kind: 'pushed', branch, commit: sha(commit.id, api), changed: actions.length };
}

/** The user's commits' push to a branch on GitLab (pushBranch). */
export async function gitlabBranch(api: PushApi, push: BranchPush, roots: HostRoots): Promise<string> {
  const project = `${roots.gitlabApi}/projects/${encodeURIComponent(api.repo.path)}`;
  await api.json<unknown>('GET', project);
  if ((await api.json<unknown>('GET', `${project}/repository/commits/${push.base}`, undefined, [404])) === undefined) {
    throw api.missingBase(push.base);
  }
  const branch = `${project}/repository/branches/${encodeURIComponent(push.branch)}`;
  let head = (await api.json<{ commit?: { id?: string } } | undefined>('GET', branch, undefined, [404]))?.commit?.id;
  if (head === undefined) {
    // GitLab answers 400 for a branch made meanwhile
    const made = await api.json<{ commit?: { id?: string } } | undefined>(
      'POST', `${project}/repository/branches?branch=${encodeURIComponent(push.branch)}&ref=${push.base}`, undefined, [400],
    );
    if (made === undefined) {
      throw api.movedMeanwhile(push.branch);
    }
    head = push.base;
  }
  // GitLab names each commit it makes by a sha of its own, so a push whose answer was lost, as when
  // the tab closed or the connection dropped after a commit landed, finds the branch past the base:
  // the commits it already has are this push's, and only the rest are sent
  const landed = head === push.base ? 0 : await pushedAlready(api, project, push, head);
  if (landed === undefined) {
    throw api.otherCommits(push.branch);
  }
  for (const commit of push.commits.slice(landed)) {
    const actions = [...commit.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, file]) => (file === null
      ? { action: 'delete', file_path: path }
      : { action: commit.added?.has(path) ? 'create' : 'update', file_path: path, content: base64(file.bytes), encoding: 'base64' }));
    // GitLab answers 400 for an action that no longer fits the branch, such as a file created meanwhile
    const made = await api.json<{ id?: string; parent_ids?: string[] } | undefined>('POST', `${project}/repository/commits`, {
      branch: push.branch, commit_message: commit.message, actions, author_name: push.author.name, author_email: push.author.email,
    }, [400]);
    if (made === undefined) {
      throw api.movedMeanwhile(push.branch);
    }
    // GitLab commits on top of whatever the branch has, which must be the commit before
    if (made.parent_ids?.[0] !== head) {
      throw api.movedMeanwhile(push.branch);
    }
    head = sha(made.id, api);
  }
  return head;
}

/**
 * How many of the push's commits, from the first, the branch's commits since the base are, with
 * `head` the last of them: each with the push's message and author, one on top of the other, and
 * the branch's files those the push's commits write and delete. Undefined when they aren't, as for
 * others' commits, or another tab's saves of other files under the same message.
 */
async function pushedAlready(api: PushApi, project: string, push: BranchPush, head: string): Promise<number | undefined> {
  const chain: { message?: string; author_name?: string; author_email?: string }[] = [];
  for (let at = head; at !== push.base; ) {
    if (chain.length === push.commits.length) {
      return undefined;
    }
    const commit = await api.json<{ message?: string; parent_ids?: string[]; author_name?: string; author_email?: string } | undefined>(
      'GET', `${project}/repository/commits/${at}`, undefined, [404],
    );
    const parent = commit?.parent_ids?.length === 1 ? commit.parent_ids[0] : undefined;
    if (parent === undefined) {
      return undefined;
    }
    chain.unshift(commit!);
    at = parent;
  }
  const landed = push.commits.slice(0, chain.length);
  const same = landed.every(({ message }, i) => chain[i]!.message?.trimEnd() === message.trimEnd()
    && chain[i]!.author_name === push.author.name && chain[i]!.author_email === push.author.email);
  return same && (await holds(api, project, head, landed)) ? chain.length : undefined;
}

// Whether the files at `ref` are those `commits` write, and none of those they delete last
async function holds(api: PushApi, project: string, ref: string, commits: readonly BranchCommit[]): Promise<boolean> {
  const written = new Map<string, Uint8Array | null>();
  for (const { files } of commits) {
    for (const [path, file] of files) {
      written.set(path, file === null ? null : file.bytes);
    }
  }
  const blobs = await blobsAt(api, project, ref);
  for (const [path, bytes] of written) {
    if (bytes === null ? blobs.has(path) : blobs.get(path) !== (await blobSha(bytes))) {
      return false;
    }
  }
  return true;
}

// The SHA-1 of each file at `ref`, by path. The tree comes 100 files a page, each page naming the next one
async function blobsAt(api: PushApi, project: string, ref: string): Promise<Map<string, string>> {
  const blobs = new Map<string, string>();
  for (let page: string | null = '1'; page !== null; ) {
    const { body, next }: { body: { id: string; path: string; type: string }[]; next: string | null } = await api.page(
      `${project}/repository/tree?ref=${ref}&recursive=true&per_page=100&page=${page}`,
    );
    for (const { id, path, type } of body) {
      if (type === 'blob') {
        blobs.set(path, id);
      }
    }
    page = next;
  }
  return blobs;
}
