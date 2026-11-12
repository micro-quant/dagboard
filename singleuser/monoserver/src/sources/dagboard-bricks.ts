// The brick ids of a dagboard as the gateway's JSON holds it, each node's `function.functionId`:
// reading them, mapping them, and what they say about the sources the dagboard uses.

import type { JsonObject } from '@bufbuild/protobuf';
import { gitReference } from '@microquant/contracts/dgb';
import { BROWSER_BUCKET, isStoredLibraryBrick, sourceOfBrick } from '@microquant/contracts/sources';
import { isObject } from '../json.ts';

/**
 * A dagboard in the gateway's JSON with each node's brick id mapped, the rest as it is. The app's
 * libraries' bricks, `_root.lib/<library>/<module.path>`, are never a source's, so they're left alone.
 */
export function mapBricks(object: JsonObject, map: (id: string) => string): JsonObject {
  return mapEveryBrick(object, (id) => (isStoredLibraryBrick(id) ? id : map(id)));
}

/**
 * A dagboard in the gateway's JSON with every node's brick id mapped, the app's libraries' among
 * them, as the two forms of a library brick's id map to each other. The rest stays as it is.
 */
export function mapEveryBrick(object: JsonObject, map: (id: string) => string): JsonObject {
  const dag = object.dag;
  const nodes = isObject(dag) ? dag.nodes : undefined;
  if (!isObject(dag) || !isObject(nodes)) {
    return object;
  }
  const mapped: JsonObject = {};
  for (const [key, node] of Object.entries(nodes)) {
    const fn = isObject(node) ? node.function : undefined;
    const id = isObject(fn) ? fn.functionId : undefined;
    mapped[key] = typeof id === 'string' && isObject(node) && isObject(fn) ? { ...node, function: { ...fn, functionId: map(id) } } : node;
  }
  return { ...object, dag: { ...dag, nodes: mapped } };
}

/** A dagboard's brick ids, node by node, as mapBricks() maps them: the app's libraries' left out. */
export function brickIdsOf(object: JsonObject | null): string[] {
  const ids: string[] = [];
  if (object !== null) {
    mapBricks(object, (id) => {
      ids.push(id);
      return id;
    });
  }
  return ids;
}

/** Every brick id of a dagboard, node by node, the app's libraries' among them. */
export function everyBrickIdOf(object: JsonObject | null): string[] {
  const ids: string[] = [];
  if (object !== null) {
    mapEveryBrick(object, (id) => {
      ids.push(id);
      return id;
    });
  }
  return ids;
}

/** The git libraries' commits a dagboard pins, each `<repo>@<commit>`, the repo's namespace in lower case. */
export function pinsOf(object: JsonObject | null): Set<string> {
  const pins = new Set<string>();
  for (const id of brickIdsOf(object)) {
    const git = gitReference(id);
    if (git !== undefined) {
      pins.add(`${git.repo.toLowerCase()}@${git.commit}`);
    }
  }
  return pins;
}

/** A git library's commit that a dagboard pins, with the paths of the bricks of it the dagboard uses. */
interface PinnedBricks {
  /** The repo's namespace, in lower case. */
  repo: string;
  commit: string;
  /** The bricks' paths, `<module.path>`, each once, in the order the dagboard's nodes name them. */
  bricks: string[];
}

/** The git libraries' commits a dagboard pins, in the order its nodes name them, each with the bricks of it that it uses. */
export function pinnedBricksOf(object: JsonObject | null): PinnedBricks[] {
  const used = new Map<string, PinnedBricks>();
  for (const id of brickIdsOf(object)) {
    const git = gitReference(id);
    if (git !== undefined) {
      const repo = git.repo.toLowerCase();
      const pinned = used.get(`${repo}@${git.commit}`) ?? { repo, commit: git.commit, bricks: [] };
      used.set(`${repo}@${git.commit}`, pinned);
      if (!pinned.bricks.includes(git.path)) {
        pinned.bricks.push(git.path);
      }
    }
  }
  return [...used.values()];
}

/**
 * Whether a stored dagboard uses a source's bricks: by a commit of it that it pins, but for `local`,
 * the user's own, or by the source's namespace.
 */
export function usesSource(object: JsonObject | null, namespace: string, local: ReadonlySet<string>): boolean {
  return brickIdsOf(object).some((id) => {
    const git = gitReference(id);
    return git === undefined ? sourceOfBrick(id, [namespace])?.namespace === namespace : git.repo.toLowerCase() === namespace && !local.has(git.commit);
  });
}

/** The names of a stored dagboard's own source's bricks, `_private/<name>`, each once. */
export function ownBricks(object: JsonObject | null): string[] {
  const names = new Set<string>();
  for (const id of brickIdsOf(object)) {
    if (id.startsWith(`${BROWSER_BUCKET}/`) && !id.slice(BROWSER_BUCKET.length + 1).includes('/')) {
      names.add(id.slice(BROWSER_BUCKET.length + 1));
    }
  }
  return [...names];
}
