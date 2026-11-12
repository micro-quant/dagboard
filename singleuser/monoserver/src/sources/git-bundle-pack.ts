// The pack of git objects a bundle carries of the commits its dagboards pin (git-pack.ts), written
// from the workspace's store (git-store.ts) and read back: each object is checked against the SHA-1
// that names it, each commit's tree against the one the bundle gives it, and a local commit's chain
// against its commit objects, before any of them is kept.

import type { JsonObject } from '@bufbuild/protobuf';
import { base64Encode } from '@bufbuild/protobuf/wire';
import type { PackedCommit } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { compare } from '../bundles/files.ts';
import { sourcePart } from '../bundles/read-source.ts';
import { isFormat4, LAYOUT_PATHS, layoutOf, LOCK, lockText, PYPROJECT } from '../bundles/repo.ts';
import { messageOf } from '../errors.ts';
import type { SaveRequest } from '../store/object-store.ts';
import { parseTree, readCommitObject, SUBMODULE_MODE, TREE_MODE, treeBytes } from './git-format.ts';
import { localChain } from './git-local-commits.ts';
import { objectSha, readPack, writePack, type PackObject } from './git-pack.ts';
import { BLOB_TYPE, BRANCH, COMMIT, GIT_TYPE, TREE, type GitStore, type LocalBranch } from './git-store.ts';

/** A commit a bundle pins, as unpack() reads it from the bundle's pack. */
export interface PinnedPackCommit {
  repo: string;
  commit: string;
  tree: string;
  local?: true;
  branch?: string;
  base?: { commit: string; tree: string };
}

/** A pack of the git objects of these commits, for a bundle (GitObjects.pack). */
export async function packCommits(workspace: GitStore, commits: Iterable<string>): Promise<{ pack: Uint8Array; packed: Map<string, PackedCommit> }> {
  const objects = new Map<string, PackObject>();
  const packed = new Map<string, PackedCommit>();
  const walk = async (sha: string): Promise<void> => {
    const entries = objects.has(sha) ? undefined : await workspace.tree(sha);
    if (entries === undefined) {
      return;
    }
    objects.set(sha, { type: 'tree', bytes: treeBytes(entries) });
    for (const { mode, sha: entry } of entries) {
      if (mode === TREE_MODE) {
        await walk(entry);
      } else if (mode !== SUBMODULE_MODE && !objects.has(entry)) {
        const bytes = await workspace.blob(entry);
        if (bytes !== undefined) {
          objects.set(entry, { type: 'blob', bytes });
        }
      }
    }
  };
  for (const commit of new Set(commits)) {
    const kept = await workspace.commit(commit);
    if (kept === undefined) {
      continue;
    }
    await walk(kept.tree);
    const chain = kept.local === undefined ? undefined : await localChain(workspace, commit);
    if (chain === undefined) {
      packed.set(commit, { tree: kept.tree });
      continue;
    }
    for (const { sha, object, tree } of chain.commits) {
      objects.set(sha, object);
      await walk(tree);
    }
    await walk(chain.base.tree);
    packed.set(commit, { tree: kept.tree, branch: kept.local!.branch, base: chain.base });
  }
  return { pack: await writePack([...objects].sort(([a], [b]) => compare(a, b)).map(([, object]) => object)), packed };
}

/** The files the app reads of each commit a bundle pins, from its pack, and kept with `keep` (GitObjects.unpack). */
export async function unpackCommits(
  workspace: GitStore, pack: Uint8Array, pins: readonly PinnedPackCommit[],
  where: string,
  { keep = false, refused }: { keep?: boolean; refused?: Map<string, string> } = {},
): Promise<Map<string, { files: Map<string, Uint8Array>; skipped: string[] }>> {
  const objects = new Map<string, PackObject>();
  for (const object of await readPack(pack, where)) {
    objects.set(await objectSha(object), object);
  }
  const read = new Map<string, { files: Map<string, Uint8Array>; skipped: string[] }>();
  const save = new Map<string, SaveRequest>();
  // Each local branch's newest commit, by how many of the user's commits it's the last of
  const heads = new Map<string, { branch: LocalBranch; length: number }>();
  for (const { repo, commit, tree, local, branch, base } of pins) {
    // The commit's objects, saved only once all of them are read
    const own = new Map<string, SaveRequest>();
    try {
      read.set(commit, await unpackCommit(workspace, objects, repo, commit, tree, where, own));
      if (local === true && branch !== undefined && base !== undefined && objects.get(commit)?.type === 'commit') {
        const length = await unpackLocal(workspace, objects, { repo, commit, tree, branch, base }, where, own);
        const key = `${repo}/${branch}`;
        if ((heads.get(key)?.length ?? 0) < length) {
          heads.set(key, { branch: { repo, name: branch, base: base.commit, head: commit }, length });
        }
      }
    } catch (err) {
      if (refused === undefined) {
        throw err;
      }
      refused.set(commit, messageOf(err));
      continue;
    }
    own.forEach((request, key) => save.set(key, request));
  }
  for (const [key, { branch }] of heads) {
    if ((await workspace.object(GIT_TYPE, `${BRANCH}${key}`)) === undefined) {
      save.set(`${BRANCH}${key}`, { type: GIT_TYPE, id: `${BRANCH}${key}`, object: { '@type': GIT_TYPE, ...branch } });
    }
  }
  if (keep && save.size > 0) {
    await workspace.store.write({ save: [...save.values()] });
  }
  return read;
}

// The user's commits that a local commit is the last of, from a pack's commit objects, back to
// the repo's commit they start on, each with its files as unpackCommit() reads them, kept as
// commitFiles() made them, on the branch the lock names, with the objects to keep in `save`.
// Answers how many there are. Throws INVALID_ARGUMENT, naming `where`, for a commit object that
// isn't one the app makes, or that names another tree, or a chain that misses a commit
async function unpackLocal(
  workspace: GitStore, objects: ReadonlyMap<string, PackObject>,
  { repo, commit, tree, branch, base }: { repo: string; commit: string; tree: string; branch: string; base: { commit: string; tree: string } },
  where: string, save: Map<string, SaveRequest>,
): Promise<number> {
  let length = 0;
  for (let at = commit; at !== base.commit; length += 1) {
    const object = objects.get(at);
    if (object?.type !== 'commit' || length > objects.size) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${where} has no commit ${at} of ${repo}, which ${commit} follows`);
    }
    const { tree: own, ...local } = readCommitObject(object.bytes, `${where}'s commit ${at}`);
    if (at === commit && own !== tree) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${where} gives ${repo} at ${at} the tree ${tree}, but its commit names ${own}`);
    }
    if (at !== commit) {
      await unpackCommit(workspace, objects, repo, at, own, where, save);
    }
    // A local commit is named by its commit object, which names its tree, so it's checked
    const record: JsonObject = { ...(save.get(`${COMMIT}${at}`)!.object as JsonObject), local: { ...local, branch } };
    delete record.packed;
    save.set(`${COMMIT}${at}`, { type: GIT_TYPE, id: `${COMMIT}${at}`, object: record });
    at = local.parent;
  }
  await unpackCommit(workspace, objects, repo, base.commit, base.tree, where, save);
  return length;
}

// A commit's files from a pack's objects, by SHA-1, as unpack() reads them, with the objects to
// keep of it in `save`
async function unpackCommit(
  workspace: GitStore, objects: ReadonlyMap<string, PackObject>, repo: string, commit: string, tree: string, where: string, save: Map<string, SaveRequest>,
): Promise<{ files: Map<string, Uint8Array>; skipped: string[] }> {
  const missing = (what: string) => new RpcError(Code.INVALID_ARGUMENT, `${where} has no ${what}`);
  // A bundle can't change the tree of a commit kept here, which its host gave
  const kept = await workspace.commit(commit);
  if (kept !== undefined && kept.tree !== tree) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${where} gives ${repo} at ${commit} the tree ${tree}, but the workspace keeps it with ${kept.tree}`);
  }
  // The commit's files, by path, and its trees' objects
  const paths = new Map<string, string>();
  const walk = (sha: string, prefix: string) => {
    const object = objects.get(sha);
    if (object?.type !== 'tree') {
      throw missing(`tree ${sha} of ${repo} at ${commit}${prefix === '' ? '' : `, its folder ${prefix.slice(0, -1)}`}`);
    }
    const entries = parseTree(object.bytes, where);
    save.set(`${TREE}${sha}`, { type: GIT_TYPE, id: `${TREE}${sha}`, object: { '@type': GIT_TYPE, entries: entries.map((e) => ({ ...e })) } });
    for (const { mode, name, sha: entry } of entries) {
      if (mode === TREE_MODE) {
        walk(entry, `${prefix}${name}/`);
      } else if (mode !== SUBMODULE_MODE) {
        paths.set(`${prefix}${name}`, entry);
      }
    }
  };
  walk(tree, '');
  const blob = (path: string): Uint8Array | undefined => {
    const object = objects.get(paths.get(path) ?? '');
    return object?.type === 'blob' ? object.bytes : undefined;
  };
  // The files that name its library, in either format
  const markers = new Map(LAYOUT_PATHS.flatMap((path) => {
    const bytes = blob(path);
    return bytes === undefined ? [] : [[path, bytes] as const];
  }));
  if (!markers.has(PYPROJECT) && !isFormat4(markers.keys(), lockText(markers.get(LOCK)))) {
    throw missing(`${PYPROJECT} of ${repo} at ${commit}`);
  }
  const layout = layoutOf(markers);
  const files = new Map(markers);
  const skipped: string[] = [];
  for (const path of [...paths.keys()].sort(compare)) {
    const part = markers.has(path) ? undefined : sourcePart(path, layout);
    const bytes = part === undefined ? undefined : blob(path);
    if (bytes !== undefined) {
      files.set(path, bytes);
    } else if (part === 'data') {
      skipped.push(path);
    } else if (part === 'code') {
      throw missing(`${path} of ${repo} at ${commit}`);
    }
  }
  for (const sha of new Set(paths.values())) {
    const object = objects.get(sha);
    if (object?.type === 'blob') {
      save.set(sha, { type: BLOB_TYPE, id: sha, object: { '@type': BLOB_TYPE, value: base64Encode(object.bytes) } });
    }
  }
  // Nothing ties a repo's commit to the tree a pack gives it, unless its host gave it here already
  save.set(`${COMMIT}${commit}`, {
    type: GIT_TYPE, id: `${COMMIT}${commit}`,
    object: { '@type': GIT_TYPE, repo, tree, read: workspace.now().toISOString(), skipped, ...((kept === undefined || kept.packed === true) && { packed: true }) } satisfies JsonObject,
  });
  return { files, skipped };
}
