// The user's own changes to the bricks of a git library's commit that a dagboard pins: each is a
// commit on top of it in the workspace's git objects, on a local branch named after the library and
// the dagboard, and the user may publish those commits to a repo of their own on GitHub, with their
// token for it, which the call gives and nothing here keeps.

import type { HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { publishedNamespace } from '@microquant/contracts/sources';
import type { GitHostsOptions } from '../bundles/git-hosts.ts';
import { pushBranch } from '../bundles/git-push.ts';
import { layoutOf, modulePath } from '../bundles/repo.ts';
import { LOCAL_AUTHOR } from './git-format.ts';
import type { GitObjects } from './git-objects.ts';
import type { Pin } from './pinned.ts';

/** A change to a brick's code, for a dagboard, with its commit's message. */
export interface BrickEdit {
  /** The brick's module path in the library's package. */
  path: string;
  code: string;
  /** The dagboard's title, which names a new local branch. */
  dagboard: string;
  message?: string;
}

/**
 * Commits a brick's new code on top of a pinned commit the workspace keeps: the brick at
 * `path`, a module path, in the library's package, on the local branch the commit is on, or a new
 * one named after the library and the dagboard. Rejects with NOT_FOUND for a commit the workspace
 * doesn't keep, or a brick it hasn't.
 */
export async function commitBrickEdit(
  objects: GitObjects, { repo, commit }: Pin, { path, code, dagboard, message }: BrickEdit,
): Promise<{ commit: string; branch: string }> {
  const [kept, read] = [await objects.commit(commit), await objects.files(commit, { packed: true })];
  if (kept === undefined || read === undefined) {
    throw new RpcError(Code.NOT_FOUND, `The workspace doesn't keep ${repo} at ${commit}`);
  }
  // In the package's folder, in either format: the edit changes that file alone
  const { library: { name: library }, folder } = layoutOf(read.files);
  const file = `${folder}${modulePath(path)}.py`;
  if (!read.files.has(file)) {
    throw new RpcError(Code.NOT_FOUND, `${repo} at ${commit} has no brick ${path}`);
  }
  const branch = kept.local?.branch ?? branchName(library, dagboard);
  const made = await objects.commitFiles(commit, new Map([[file, new TextEncoder().encode(code)]]), { branch, message: message ?? `Change ${path}` });
  return { commit: made, branch };
}

/**
 * The user's commits that a pinned commit is the last of, back to the repo's commit they
 * start on, and with a token, pushes them to `to`, a repo of the user's on GitHub, on a branch
 * named as their local branch, and keeps the commit pushed. Rejects with NOT_FOUND for a commit
 * the workspace doesn't keep, FAILED_PRECONDITION for one of the repo's own, and as pushBranch() does.
 */
export async function publishBrickEdits(
  objects: GitObjects, git: GitHostsOptions | undefined, { commit }: Pin, { to, token }: { to: HostedRepo; token?: string },
): Promise<{ base: string; branch?: string; messages: string[]; pushed?: string }> {
  const { base, branch, commits } = await objects.localCommits(commit);
  const messages = commits.map(({ commit: { local } }) => local.message);
  if (token === undefined) {
    return { base, ...(branch !== undefined && { branch }), messages };
  }
  if (branch === undefined) {
    throw new RpcError(Code.FAILED_PRECONDITION, `${commit} is the repo's own commit, with no change of yours to publish`);
  }
  if (to.host !== 'github.com') {
    throw new RpcError(Code.UNIMPLEMENTED, `The app publishes your changes to GitHub alone for now, not to ${to.host}`);
  }
  const sent = [];
  for (const { sha, commit: { tree, local }, files } of commits) {
    const changed = new Map<string, { mode: string; bytes: Uint8Array } | null>();
    for (const [path, entry] of files) {
      const bytes = entry === null ? undefined : await objects.blob(entry.sha);
      if (entry !== null && bytes === undefined) {
        throw new RpcError(Code.DATA_LOSS, `The workspace doesn't keep ${path} of your commit ${sha}`);
      }
      changed.set(path, entry === null ? null : { mode: entry.mode, bytes: bytes! });
    }
    sent.push({ message: `${local.message}\n`, time: new Date(local.time), tree, files: changed });
  }
  const pushed = await pushBranch(to, { base, branch, commits: sent, author: LOCAL_AUTHOR, token }, git);
  await objects.keepPushed(commit, pushed, publishedNamespace(to));
  return { base, branch, messages, pushed };
}

/**
 * A local branch's name, after the library and the dagboard, `<library>-<title>` in lower case,
 * with `-` for each run of other characters than letters and digits, which git takes in a branch's
 * name. Letters, their marks and digits in any script stay, so that titles such as `Отчёт` and `Анализ` give
 * branches of their own, and composed, so that a title's two spellings of `é` give one.
 */
export const branchName = (library: string, dagboard: string): string =>
  `${library}-${dagboard}`.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/gu, '') || 'local';
