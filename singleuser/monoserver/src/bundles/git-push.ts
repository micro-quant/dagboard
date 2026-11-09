// Pushing the workspace to a repo on GitHub or GitLab, through the hosts' own REST APIs,
// which answer any origin's CORS requests, with the user's token for the host, which the call's
// metadata brings and nothing here keeps. A push is one commit on the default branch, on top of its
// last one, of the files a repo to share holds: those the branch doesn't have, or has otherwise, and
// the deletes of the files in the workspace's own folders that the workspace no longer has. The
// branch's other files, such as a licence, stay as they are. A file is the same when its git blob's
// SHA-1 is the one the branch's tree has, so a push sends only what changed, and none at all when
// nothing did.
//
// The push is refused, as `moved`, when the branch moved since the workspace's last push to it, or
// has a workspace that this one never pushed, unless the user pushes on top of it.
//
// The user's own commits to a git library are pushed as they are, each with its message,
// time and tree, to a branch of a repo of theirs, typically their fork of the library's repo, on
// top of the repo's commit they start on, which that repo must have. So are the saves into a git
// source the user may push to, to its own branch.
//
// GitHub takes the repo, the branch's ref, the commit's tree, its files listed at once, a blob for
// each binary file that changed, the tree with the text files in it, the commit, and the ref moved
// to it, which GitHub refuses unless the commit follows the one the push started from. An empty repo
// first gets the README as its first commit, through the contents API, since its git API refuses
// to write anything until the repo has a commit. GitLab takes the project, the branch, its tree, 100
// files a page, and one commit of the changes as actions, which follows whatever the branch has then.
// A branch push to GitLab sends each commit so, and refuses one that didn't follow the commit before.
//
// This module keeps the functions the rest of the app calls, which choose the host. Their parts
// are in git-push/: what a push sends (push.ts), the one place a push's request is sent, with the
// token, and its answer mapped to an error (api.ts), a file's blob SHA-1 and whether it's text
// (blobs.ts), what a push changes and whether the branch moved (changes.ts), and each host's
// requests and answers (github.ts, gitlab.ts).

import type { HostedRepo, RepoPush } from '@microquant/contracts/bundles';
import { HOST_ROOTS, type GitHostsOptions } from './git-hosts.ts';
import { PushApi } from './git-push/api.ts';
import { githubBranch, githubPush } from './git-push/github.ts';
import { gitlabBranch, gitlabPush } from './git-push/gitlab.ts';
import type { BranchPush, Push } from './git-push/push.ts';

export { blobSha } from './git-push/blobs.ts';
export type { BranchCommit } from './git-push/push.ts';

/**
 * Pushes `push.files` to the default branch of `repo`, and resolves with how it went. Rejects with
 * UNAUTHENTICATED for a token the host refuses, PERMISSION_DENIED for one that can't write the
 * repo, or for a branch that GitHub's protection rules or rulesets don't let it move, NOT_FOUND
 * for a repo that isn't there or that the token can't see, ABORTED when the branch moved while
 * pushing, RESOURCE_EXHAUSTED once the host's limit of requests is used up or for a tree too large
 * for the host to list, and UNAVAILABLE when the host can't be reached or fails.
 */
export function pushRepo(
  repo: HostedRepo, push: Push, { fetch = (url, init) => globalThis.fetch(url, init), roots = HOST_ROOTS }: GitHostsOptions = {},
): Promise<RepoPush> {
  const api = new PushApi(repo, push.token, fetch);
  return repo.host === 'github.com' ? githubPush(api, push, roots) : gitlabPush(api, push, roots);
}

/**
 * Pushes `push.commits` to the branch `push.branch` of `repo` on top of `push.base`, and resolves
 * with the last commit's sha there. On GitHub, the branch is made, or moved on when it holds an
 * earlier push of the same commits, which GitHub names by the same shas again. On GitLab,
 * each commit is one of its commit-actions API's, which names it by a sha of its own, on a branch
 * that is made at the base, or is at it. Rejects as pushRepo() does, with FAILED_PRECONDITION for a
 * repo that hasn't the base commit, or whose branch has other commits.
 */
export function pushBranch(
  repo: HostedRepo, push: BranchPush, { fetch = (url, init) => globalThis.fetch(url, init), roots = HOST_ROOTS }: GitHostsOptions = {},
): Promise<string> {
  const api = new PushApi(repo, push.token, fetch);
  return repo.host === 'github.com' ? githubBranch(api, push, roots) : gitlabBranch(api, push, roots);
}
