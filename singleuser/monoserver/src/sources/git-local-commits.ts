// The user's own commits of a git library, which the workspace makes and keeps (git-store.ts): a
// commit of changed files on a local branch, the chain of them back to the repo's commit they start
// on, with what each changes or as git's commit objects, and the commit a host made of one that the
// user published.

import type { JsonObject } from '@bufbuild/protobuf';
import { base64Encode } from '@bufbuild/protobuf/wire';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { blobSha } from '../bundles/git-push.ts';
import { commitObject, type GitTreeEntry } from './git-format.ts';
import { objectSha, type PackObject } from './git-pack.ts';
import { BLOB_TYPE, BRANCH, COMMIT, GIT_TYPE, TREE, type GitStore, type KeptCommit, type LocalCommit } from './git-store.ts';
import { emptyTree, fileEntries, withFile, withoutFile } from './git-trees.ts';

/** Commits `changes` on top of `parent` on a local branch, and answers the commit (GitObjects.commitFiles). */
export async function commitFiles(
  workspace: GitStore, parent: string, changes: ReadonlyMap<string, Uint8Array | null>,
  { branch, message, listed = true }: { branch: string; message: string; listed?: boolean },
): Promise<string> {
  const kept = await workspace.commit(parent);
  if (kept === undefined) {
    throw new RpcError(Code.NOT_FOUND, `The workspace doesn't keep the commit ${parent}`);
  }
  const trees = new Map<string, GitTreeEntry[]>();
  const blobs = new Map<string, Uint8Array>();
  let root = kept.tree;
  for (const [path, bytes] of changes) {
    if (bytes === null) {
      root = (await withoutFile(workspace, root, path.split('/'), trees)) ?? (await emptyTree(trees));
      continue;
    }
    const sha = await blobSha(bytes);
    blobs.set(sha, bytes);
    root = await withFile(workspace, root, path.split('/'), sha, trees);
  }
  const time = workspace.now().toISOString();
  const sha = await objectSha(commitObject(root, { parent, message, time }));
  const branched = listed ? (await workspace.branches()).find((it) => it.repo === kept.repo && it.name === branch) : undefined;
  const local: LocalCommit = { parent, branch, message, time };
  await workspace.store.write({
    save: [
      ...[...blobs].map(([id, bytes]) => ({ type: BLOB_TYPE, id, object: { '@type': BLOB_TYPE, value: base64Encode(bytes) } })),
      ...[...trees].map(([id, entries]) => ({ type: GIT_TYPE, id: `${TREE}${id}`, object: { '@type': GIT_TYPE, entries: entries.map((e) => ({ ...e })) } })),
      {
        type: GIT_TYPE, id: `${COMMIT}${sha}`,
        object: {
          '@type': GIT_TYPE, repo: kept.repo, tree: root, read: time, skipped: kept.skipped.filter((path) => !changes.has(path)), local: { ...local },
        } satisfies JsonObject,
      },
      ...(listed ? [{
        type: GIT_TYPE, id: `${BRANCH}${kept.repo}/${branch}`,
        object: { '@type': GIT_TYPE, repo: kept.repo, name: branch, base: branched?.base ?? parent, head: sha },
      }] : []),
    ],
  });
  return sha;
}

/** One of the user's commits, with the files it changes from the one before (localCommits). */
export interface ChangedCommit {
  sha: string;
  commit: KeptCommit & { local: LocalCommit };
  files: Map<string, GitTreeEntry | null>;
  added: Set<string>;
}

/** The user's commits that `sha` is the last of, back to the repo's, oldest first (GitObjects.localCommits). */
export async function localCommits(workspace: GitStore, sha: string): Promise<{ base: string; branch?: string; commits: ChangedCommit[] }> {
  const commits: ChangedCommit[] = [];
  for (let at = sha; ;) {
    const kept = await workspace.commit(at);
    if (kept === undefined) {
      throw new RpcError(Code.NOT_FOUND, `The workspace doesn't keep the commit ${at}`);
    }
    if (kept.local === undefined) {
      return { base: at, ...(commits.length > 0 && { branch: commits[0]!.commit.local.branch }), commits };
    }
    const parent = await workspace.commit(kept.local.parent);
    if (parent === undefined) {
      throw new RpcError(Code.NOT_FOUND, `The workspace doesn't keep the commit ${kept.local.parent}`);
    }
    const [before, after] = [await fileEntries(workspace, parent.tree), await fileEntries(workspace, kept.tree)];
    const files = new Map<string, GitTreeEntry | null>();
    const added = new Set<string>();
    for (const [path, entry] of after) {
      const old = before.get(path);
      if (old?.sha !== entry.sha || old.mode !== entry.mode) {
        files.set(path, entry);
      }
      if (old === undefined) {
        added.add(path);
      }
    }
    for (const path of before.keys()) {
      if (!after.has(path)) {
        files.set(path, null);
      }
    }
    commits.unshift({ sha: at, commit: { ...kept, local: kept.local }, files, added });
    at = kept.local.parent;
  }
}

/** Keeps the commit a host made of a local commit, with its tree (GitObjects.keepPushed). */
export async function keepPushed(workspace: GitStore, local: string, pushed: string, repo: string): Promise<void> {
  const kept = await workspace.commit(local);
  if (kept === undefined) {
    throw new RpcError(Code.NOT_FOUND, `The workspace doesn't keep the commit ${local}`);
  }
  if (pushed !== local) {
    await workspace.store.save({
      type: GIT_TYPE, id: `${COMMIT}${pushed}`,
      object: { '@type': GIT_TYPE, repo, tree: kept.tree, read: workspace.now().toISOString(), skipped: [...kept.skipped] } satisfies JsonObject,
    });
  }
}

/** The commit objects of the user's commits back to their base, as a pack carries them (localChain). */
interface LocalChain {
  commits: { sha: string; object: PackObject; tree: string }[];
  base: { commit: string; tree: string };
}

/**
 * The commit objects of the user's commits that `sha` is the last of, back to the repo's commit
 * they start on, its base, or undefined when one isn't kept here, or isn't the commit git names
 * by its SHA-1, as a commit made by an older release may not be.
 */
export async function localChain(workspace: GitStore, sha: string): Promise<LocalChain | undefined> {
  const commits: { sha: string; object: PackObject; tree: string }[] = [];
  for (let at = sha; ;) {
    const kept = await workspace.commit(at);
    if (kept === undefined || commits.some((it) => it.sha === at)) {
      return undefined;
    }
    if (kept.local === undefined) {
      return { commits, base: { commit: at, tree: kept.tree } };
    }
    const object = commitObject(kept.tree, kept.local);
    if ((await objectSha(object)) !== at) {
      return undefined;
    }
    commits.push({ sha: at, object, tree: kept.tree });
    at = kept.local.parent;
  }
}
