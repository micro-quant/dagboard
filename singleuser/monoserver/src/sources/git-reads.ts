// What the app reads of a git library's commit: from the workspace's store when the commit is kept
// there (git-store.ts), and otherwise from its host's listing (git-hosts.ts), with each file checked
// against the SHA-1 the listing gives it, and the commit, its trees and those blobs kept, so the next
// read needs no host. Files that the app doesn't read as the source's are read from the host and
// kept nowhere (otherFiles).

import type { JsonObject } from '@bufbuild/protobuf';
import { base64Encode } from '@bufbuild/protobuf/wire';
import { SOURCE_LIMIT_BYTES, SOURCE_LIMIT_FILES, type HostedRepo, type SourceRead } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isCommit, publishedNamespace } from '@microquant/contracts/sources';
import { compare, zip } from '../bundles/files.ts';
import { listedTree, readTree, type GitHostsOptions, type GitTree, type ListedTree } from '../bundles/git-hosts.ts';
import { blobSha } from '../bundles/git-push.ts';
import { commitsSince, readSourceFiles, sourcePart } from '../bundles/read-source.ts';
import { isFormat4, LAYOUT_PATHS, layoutOf, LOCK, lockText, PYPROJECT } from '../bundles/repo.ts';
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
  // The files that name its library, in either format, as its read kept them
  const markers = new Map<string, Uint8Array>();
  for (const path of LAYOUT_PATHS) {
    const blob = paths.get(path);
    const bytes = blob === undefined ? undefined : await workspace.blob(blob);
    if (blob !== undefined && bytes === undefined) {
      return undefined;
    }
    if (bytes !== undefined) {
      markers.set(path, bytes);
    }
  }
  if (!markers.has(PYPROJECT) && !isFormat4(markers.keys(), lockText(markers.get(LOCK)))) {
    return undefined;
  }
  const layout = layoutOf(markers);
  const skipped = new Set(commit.skipped);
  const files = new Map(markers);
  for (const [path, blob] of [...paths].sort(([a], [b]) => compare(a, b))) {
    if (!files.has(path) && sourcePart(path, layout) !== undefined && !skipped.has(path)) {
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

/**
 * Picks the paths of a commit's files to read and keep, of `paths`, all its files' paths: it may
 * first read a few, with `read`, such as a library's pyproject.toml, to tell which folders hold what.
 */
export type PickRead = (paths: readonly string[], read: (path: string) => Promise<Uint8Array | undefined>) => Promise<string[]>;

/** The commit read, and the files picked, by path. */
export interface PickedRead {
  /** The ref asked for, or the default branch's name, and the commit it resolved to. */
  ref: string;
  commit: string;
  files: Map<string, Uint8Array>;
}

/**
 * The files of a repo's commit at `ref` that `pick` picks, from the workspace where it keeps them
 * from an earlier read with a pick, and else from its host, checked against the SHA-1s the listing
 * gives them, and kept, with the commit and its trees, and the paths picked, so that the next read
 * of that commit needs no host (GitObjects.fetchPicked). Where `listed`, a listing the app's build
 * made, is of `ref` or of its commit, it's the listing, so the host's API isn't asked for one, and
 * only the files picked are read; where the host has none of them at that commit, as when the repo
 * isn't public, the host's own listing is read instead. Rejects as readTree() does,
 * RESOURCE_EXHAUSTED for more files or bytes than the app reads from a source, and UNAVAILABLE when
 * the host answers other files than its listing names.
 */
export async function fetchPicked(
  workspace: GitStore, git: GitHostsOptions, repo: HostedRepo, ref: string, pick: PickRead, token?: string, listed?: ListedTree,
): Promise<PickedRead> {
  if (isCommit(ref)) {
    const kept = await keptPicked(workspace, ref);
    if (kept !== undefined) {
      return { ref, commit: ref, files: kept };
    }
  }
  const given = listed !== undefined && (ref === listed.ref || ref === listed.commit) ? listedTree(repo, listed, git, token) : undefined;
  if (given !== undefined) {
    try {
      return await pickFrom(workspace, repo, given, pick);
    } catch (err) {
      if (!(err instanceof RpcError && err.code === Code.NOT_FOUND)) {
        throw err;
      }
    }
  }
  return pickFrom(workspace, repo, await readTree(repo, ref, git, token), pick);
}

// The files of `tree` that `pick` picks, as fetchPicked() reads and keeps them
async function pickFrom(workspace: GitStore, repo: HostedRepo, tree: GitTree, pick: PickRead): Promise<PickedRead> {
  const name = `${repo.host}/${repo.path}`;
  const kept = await keptPicked(workspace, tree.commit);
  if (kept !== undefined) {
    return { ref: tree.ref, commit: tree.commit, files: kept };
  }
  const byPath = new Map(tree.files.filter(({ link }) => link !== true).map((file) => [file.path, file]));
  const read = async (path: string): Promise<Uint8Array | undefined> => {
    const file = byPath.get(path);
    if (file === undefined) {
      return undefined;
    }
    return (file.sha === undefined ? undefined : await workspace.blob(file.sha)) ?? (await tree.read(path, SOURCE_LIMIT_BYTES));
  };
  const read1 = new Map<string, Promise<Uint8Array | undefined>>();
  const once = (path: string) => {
    let bytes = read1.get(path);
    if (bytes === undefined) {
      bytes = read(path);
      read1.set(path, bytes);
    }
    return bytes;
  };
  const picked = [...new Set(await pick([...byPath.keys()], once))].filter((path) => byPath.has(path)).sort(compare);
  if (picked.length > SOURCE_LIMIT_FILES) {
    throw new RpcError(Code.RESOURCE_EXHAUSTED, `${name} at ${tree.ref} has ${picked.length} files the app would read, more than the ${SOURCE_LIMIT_FILES} it reads from a source`);
  }
  const size = picked.reduce((sum, path) => sum + (byPath.get(path)!.size ?? 0), 0);
  if (size > SOURCE_LIMIT_BYTES) {
    throw new RpcError(Code.RESOURCE_EXHAUSTED, `${name} at ${tree.ref} has more than the ${SOURCE_LIMIT_BYTES / 1024 / 1024} MB the app reads from a source`);
  }
  const files = new Map<string, Uint8Array>();
  let next = 0;
  const reader = async () => {
    while (next < picked.length) {
      const path = picked[next++]!;
      const bytes = await once(path);
      if (bytes === undefined) {
        throw new RpcError(Code.RESOURCE_EXHAUSTED, `${name}'s ${path} at ${tree.ref} is larger than the app reads from a source`);
      }
      files.set(path, bytes);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PICKED_READERS, picked.length) }, reader));
  const blobs = new Map<string, Uint8Array>();
  const shas = new Map<string, string>();
  for (const path of picked) {
    const bytes = files.get(path)!;
    const sha = await blobSha(bytes);
    const listed = byPath.get(path)?.sha;
    if (listed !== undefined && listed !== sha) {
      throw new RpcError(Code.UNAVAILABLE, `${name} answered a file for ${path} at ${tree.commit} that isn't the one its tree lists`);
    }
    blobs.set(sha, bytes);
    shas.set(path, sha);
  }
  const { root, objects } = await treesOf(name, tree, shas);
  const was = await workspace.object(GIT_TYPE, `${COMMIT}${tree.commit}`);
  const save: SaveRequest[] = [
    ...[...blobs].map(([sha, bytes]) => ({ type: BLOB_TYPE, id: sha, object: { '@type': BLOB_TYPE, value: base64Encode(bytes) } })),
    ...[...objects].map(([sha, entries]) => ({ type: GIT_TYPE, id: `${TREE}${sha}`, object: { '@type': GIT_TYPE, entries: entries.map((e) => ({ ...e })) } })),
    {
      type: GIT_TYPE, id: `${COMMIT}${tree.commit}`,
      object: {
        '@type': GIT_TYPE, repo: publishedNamespace(repo), tree: root, read: workspace.now().toISOString(),
        skipped: Array.isArray(was?.skipped) ? was.skipped : [], [PICKED]: picked,
      } satisfies JsonObject,
    },
  ];
  // All at once, so a collect() never finds the commit without its objects
  await workspace.store.write({ save });
  return { ref: tree.ref, commit: tree.commit, files };
}

// How many files a picked read reads at once
const PICKED_READERS = 8;

// The field of a kept commit that lists the paths a picked read kept
const PICKED = 'picked';

/**
 * The files a picked read kept of a commit, by path, or undefined when the workspace doesn't keep
 * the commit from such a read, or lacks a blob of it.
 */
export async function keptPicked(workspace: GitStore, sha: string): Promise<Map<string, Uint8Array> | undefined> {
  const object = await workspace.object(GIT_TYPE, `${COMMIT}${sha}`);
  const picked = object?.[PICKED];
  const commit = Array.isArray(picked) ? await workspace.commit(sha) : undefined;
  if (commit === undefined || commit.packed === true) {
    return undefined;
  }
  const paths = await blobsOf(workspace, commit.tree);
  const files = new Map<string, Uint8Array>();
  for (const path of (picked as unknown[]).filter((value): value is string => typeof value === 'string')) {
    const blob = paths.get(path);
    const bytes = blob === undefined ? undefined : await workspace.blob(blob);
    if (bytes === undefined) {
      return undefined;
    }
    files.set(path, bytes);
  }
  return files;
}
