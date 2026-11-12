// What the app reads of a git library's commit: from the workspace's store when the commit is kept
// there (git-store.ts), and otherwise from its host's listing (git-hosts.ts), with each file checked
// against the SHA-1 the listing gives it, and the commit, its trees and those blobs kept, so the next
// read needs no host. Files that the app doesn't read as the source's are read from the host and
// kept nowhere (otherFiles).

import type { JsonObject } from '@bufbuild/protobuf';
import { base64Encode } from '@bufbuild/protobuf/wire';
import type { HostedRepo, SourceRead } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isCommit, publishedNamespace } from '@microquant/contracts/sources';
import { compare, zip } from '../bundles/files.ts';
import { readTree, type GitHostsOptions, type GitTree } from '../bundles/git-hosts.ts';
import { blobSha } from '../bundles/git-push.ts';
import { commitsSince, readSourceFiles, sourcePart } from '../bundles/read-source.ts';
import { decode, PYPROJECT, readPyproject } from '../bundles/repo.ts';
import type { SaveRequest } from '../store/object-store.ts';
import { treesOf } from './git-format.ts';
import { BLOB_TYPE, COMMIT, GIT_TYPE, TREE, type GitStore } from './git-store.ts';
import { blobsOf } from './git-trees.ts';

/** Which of the paths in a commit's tree to read beside what the app reads of it as a source's. */
export type PickFiles = (paths: readonly string[]) => string[];

/** The most bytes of a file otherFiles() reads. */
const OTHER_FILE_LIMIT = 256 * 1024;

/** What the app reads of a repo at `ref`, from the workspace or its host (GitObjects.fetch). */
export async function fetchSource(
  workspace: GitStore, git: GitHostsOptions,
  repo: HostedRepo, ref?: string, since?: string, token?: string, { packed = false, also }: { packed?: boolean; also?: PickFiles } = {},
): Promise<SourceRead & { also?: Map<string, Uint8Array> }> {
  if (ref !== undefined && isCommit(ref) && since === undefined) {
    const kept = await keptFiles(workspace, ref, { packed });
    // A commit kept here keeps none of the other files, so one that has some reads its host
    if (kept !== undefined && (also === undefined || also([...((await keptPaths(workspace, ref)) ?? [])]).length === 0)) {
      return { origin: { kind: 'git', repo, ref, commit: ref }, bundle: zip(kept.files), skipped: kept.skipped, ...(also !== undefined && { also: new Map() }) };
    }
  }
  const tree = await readTree(repo, ref, git, token);
  return {
    origin: { kind: 'git', repo, ref: tree.ref, commit: tree.commit }, ...(await readListing(workspace, publishedNamespace(repo), tree, since, `${repo.host}/${repo.path}`)),
    ...(also !== undefined && { also: await otherFiles(tree, also) }),
  };
}

/** The paths of the files in a commit kept in the workspace, or undefined when it isn't kept. */
export async function keptPaths(workspace: GitStore, sha: string): Promise<string[] | undefined> {
  const commit = await workspace.commit(sha);
  return commit === undefined ? undefined : [...(await blobsOf(workspace, commit.tree)).keys()];
}

/** What the app reads of `tree`, another reader's listing of a commit, kept in the workspace (GitObjects.read). */
export async function readListing(workspace: GitStore, repo: string, tree: GitTree, since?: string, name = repo): Promise<Omit<SourceRead, 'origin'>> {
  const kept = tree.tree === undefined || (await workspace.commit(tree.commit))?.tree === tree.tree ? await keptFiles(workspace, tree.commit) : undefined;
  const { files, skipped } = kept ?? (await keepListing(workspace, repo, tree, name));
  return { bundle: zip(files), skipped, ...(since !== undefined && { commits: await commitsSince(tree, since) }) };
}

/**
 * The files the app reads of a commit kept in the workspace, by path, with the data files left out,
 * or undefined when it isn't kept, or a blob it needs isn't, or a bundle's pack gave it, unless
 * `packed`, as for a dagboard that pins it.
 */
export async function keptFiles(
  workspace: GitStore, sha: string, { packed = false }: { packed?: boolean } = {},
): Promise<{ files: Map<string, Uint8Array>; skipped: string[] } | undefined> {
  const commit = await workspace.commit(sha);
  if (commit === undefined || (commit.packed === true && !packed)) {
    return undefined;
  }
  const paths = await blobsOf(workspace, commit.tree);
  const pyproject = paths.get(PYPROJECT);
  const bytes = pyproject === undefined ? undefined : await workspace.blob(pyproject);
  if (bytes === undefined) {
    return undefined;
  }
  const { name: library } = readPyproject(decode(PYPROJECT, bytes));
  const skipped = new Set(commit.skipped);
  const files = new Map([[PYPROJECT, bytes]]);
  for (const [path, blob] of [...paths].sort(([a], [b]) => compare(a, b))) {
    if (path !== PYPROJECT && sourcePart(path, library) !== undefined && !skipped.has(path)) {
      const kept = await workspace.blob(blob);
      if (kept === undefined) {
        return undefined;
      }
      files.set(path, kept);
    }
  }
  return { files, skipped: commit.skipped };
}

// Reads what the app reads of the tree's commit, from the blobs kept here where it can and the
// host otherwise, checks each against its SHA-1, and keeps the commit, its trees and those blobs
async function keepListing(workspace: GitStore, namespace: string, tree: GitTree, repo: string): Promise<{ files: Map<string, Uint8Array>; skipped: string[] }> {
  // Its symbolic links read as missing, as the workspace's kept commit leaves them out (blobsOf)
  const byPath = new Map(tree.files.filter(({ link }) => link !== true).map((file) => [file.path, file]));
  const { files, skipped } = await readSourceFiles({
    name: `${repo} at ${tree.ref}`,
    list: async () => tree.files,
    read: async (path, limit) => {
      const file = byPath.get(path);
      if (file === undefined) {
        return 'missing';
      }
      const bytes = (file.sha === undefined ? undefined : await workspace.blob(file.sha)) ?? (await tree.read(path, limit));
      return bytes === undefined || bytes.length > limit ? 'too large' : bytes;
    },
  });
  const blobs = new Map<string, Uint8Array>();
  const shas = new Map<string, string>();
  for (const [path, bytes] of files) {
    const sha = await blobSha(bytes);
    const listed = byPath.get(path)?.sha;
    if (listed !== undefined && listed !== sha) {
      throw new RpcError(Code.UNAVAILABLE, `${repo} answered a file for ${path} at ${tree.commit} that isn't the one its tree lists`);
    }
    blobs.set(sha, bytes);
    shas.set(path, sha);
  }
  const { root, objects } = await treesOf(repo, tree, shas);
  const save: SaveRequest[] = [
    ...[...blobs].map(([sha, bytes]) => ({ type: BLOB_TYPE, id: sha, object: { '@type': BLOB_TYPE, value: base64Encode(bytes) } })),
    ...[...objects].map(([sha, entries]) => ({ type: GIT_TYPE, id: `${TREE}${sha}`, object: { '@type': GIT_TYPE, entries: entries.map((e) => ({ ...e })) } })),
    {
      type: GIT_TYPE, id: `${COMMIT}${tree.commit}`,
      object: { '@type': GIT_TYPE, repo: namespace, tree: root, read: workspace.now().toISOString(), skipped } satisfies JsonObject,
    },
  ];
  // All at once, so a collect() never finds the commit without its objects
  await workspace.store.write({ save });
  return { files, skipped };
}

/**
 * The files of `tree`, a host's listing of a commit, that `pick` picks, by path, read from the host
 * and kept nowhere, since nothing but the read that asks for them needs them: those larger than
 * OTHER_FILE_LIMIT are left out.
 */
export async function otherFiles(tree: Pick<GitTree, 'files' | 'read'>, pick: PickFiles): Promise<Map<string, Uint8Array>> {
  const found = await Promise.all(pick(tree.files.flatMap(({ path, link }) => (link === true ? [] : [path]))).map(async (path) => [path, await tree.read(path, OTHER_FILE_LIMIT)] as const));
  return new Map(found.filter((entry): entry is readonly [string, Uint8Array] => entry[1] !== undefined && entry[1].length <= OTHER_FILE_LIMIT));
}
