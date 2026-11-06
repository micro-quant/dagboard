// What a move of a git library's nodes to one of its versions plans: the bricks it moves, the
// versions they move from, the API check of each brick at the version, what the API check says,
// and what follows once a brick is mapped: the next brick that maps, or the replaces.
import { formatList, t } from '@microquant/model/core/i18n/locale';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type { GitVersionReview } from '@microquant/contracts/sources';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import { compareSlots } from '@microquant/model/dashboards/utils/brick-api';
import {
  mapSlots,
  type SlotMapping,
  type Wiring,
} from '@microquant/model/dashboards/utils/slot-mapping';

import {
  breakingText,
  breaks,
  claimsSameApi,
  versionChange,
  type LibraryNode,
  type VersionChange,
} from '../git-versions.ts';

/** A move of a git library's nodes to one of its versions. */
export interface VersionMove {
  repo: string;
  commit: string;
  /** The version's tag, if it has one. */
  tag?: string;
  /** The version as the editor names it: its tag, or its commit's short hash. */
  name: string;
  /** The nodes that move, the one Replace brick… opened on first, with the tags of the versions they're at, if any. */
  nodes: (LibraryNode & { tag?: string })[];
  /** Whether the dagboard's bricks use the version already, so the user trusted it: aligning on it needs no review. */
  trusted: boolean;
  /** For a move from the user's own change, the version it starts on, as the editor names it. */
  base?: string;
}

/** A replace the move makes: nodes of one brick, to the brick at the version, with where each slot goes. */
export interface Replacement {
  nodeIds: number[];
  node: FunctionNode;
  mapping: SlotMapping;
}

/**
 * A brick of the move, by module path, at the version: what it changes for its nodes, or that the
 * version hasn't it. Its nodes have the same slots: those of a brick whose slots differ between
 * the versions they're at are planned apart, one plan for each set of slots.
 */
export interface Planned {
  path: string;
  nodeIds: number[];
  /** The versions its nodes are at, as the editor names them, where the brick's nodes are planned apart. */
  from?: string[];
  change?: VersionChange;
  /** Whether a tag of the nodes' major version breaks its API, which a minor or patch may not. */
  flagged: boolean;
}

/** A version the move's nodes move from, with the bricks its nodes use. */
export interface MoveFrom {
  commit: string;
  /** As the editor names it: its tag, or its commit's short hash. */
  name: string;
  bricks: string[];
}

/** The nodes of the move, by the brick each uses, that aren't at the version already, in the move's order. */
export function bricksOf(
  move: VersionMove
): { path: string; nodeIds: number[] }[] {
  const bricks = new Map<string, number[]>();
  move.nodes
    .filter(({ git }) => git.commit !== move.commit)
    .forEach(({ nodeId, git }) => {
      bricks.set(git.path, [...(bricks.get(git.path) ?? []), nodeId]);
    });
  return [...bricks].map(([path, nodeIds]) => ({ path, nodeIds }));
}

/** The versions the nodes move from, each with its bricks, in the move's order. */
export function versionsFrom(move: VersionMove): MoveFrom[] {
  return [
    ...new Set(
      move.nodes
        .filter(({ git }) => git.commit !== move.commit)
        .map(({ git }) => git.commit)
    ),
  ].map((commit) => {
    const nodes = move.nodes.filter(({ git }) => git.commit === commit);
    return {
      commit,
      name: nodes[0]!.tag ?? commit.slice(0, 7),
      bricks: [...new Set(nodes.map(({ git }) => git.path))],
    };
  });
}

// Whether two nodes' slots map alike: the same names, types and containers, whatever their order
// or defaults
const sameSlots = (a: FunctionNode, b: FunctionNode) => {
  const changes = compareSlots(a, b);
  return [...changes.inputs, ...changes.outputs].every(
    ({ kind }) => kind === 'default' || kind === 'moved'
  );
};

/**
 * The API check of each brick of a move, by `metadata`, its metadata at the version where the
 * repo keeps it or the version, trusted, gives it, undefined where the version hasn't the brick.
 * A brick's nodes may be at several versions with different slots: each set of slots is
 * checked, and so mapped, on its own, as the first node with it stands for the nodes with it.
 */
export function planMove(
  move: VersionMove,
  wiring: Wiring,
  metadata: (path: string) => FunctionMetadataJson | undefined
): Planned[] {
  const byId = new Map(move.nodes.map((node) => [node.nodeId, node]));
  const nodeOf = (nodeId: number) => wiring.nodesById[nodeId] as FunctionNode;
  return bricksOf(move).flatMap(({ path, nodeIds }): Planned[] => {
    const after = metadata(path);
    if (after === undefined) return [{ path, nodeIds, flagged: false }];
    // The brick's nodes, by their slots, in the move's order
    const groups: number[][] = [];
    nodeIds.forEach((nodeId) => {
      const group = groups.find((ids) =>
        sameSlots(nodeOf(ids[0]!), nodeOf(nodeId))
      );
      if (group) group.push(nodeId);
      else groups.push([nodeId]);
    });
    return groups.map((ids) => {
      const nodes = ids.map((nodeId) => byId.get(nodeId)!);
      const change = versionChange(
        nodeOf(ids[0]!),
        nodes[0]!.git,
        move.commit,
        after
      );
      return {
        path,
        nodeIds: ids,
        ...(groups.length > 1 && {
          from: [
            ...new Set(
              nodes.map(({ git, tag }) => tag ?? git.commit.slice(0, 7))
            ),
          ],
        }),
        change,
        flagged:
          breaks(change) &&
          nodes.some(({ tag }) => claimsSameApi(tag, move.tag)),
      };
    });
  });
}

/**
 * A brick's metadata at the version as the reviews keep it: kept, with none where the version
 * hasn't the brick or with the metadata the repo keeps for it, or not kept, so the version,
 * once trusted, gives it.
 */
export function reviewedMetadata(
  reviews: GitVersionReview[],
  path: string
):
  | { kept: true; metadata: FunctionMetadataJson | undefined }
  | { kept: false } {
  const kept = reviews
    .flatMap((review) => review.bricks)
    .find((brick) => brick.path === path);
  if (kept?.present === false) return { kept: true, metadata: undefined };
  if (kept?.after !== undefined) return { kept: true, metadata: kept.after };
  return { kept: false };
}

/**
 * The API check a version's review shows, by the metadata the repo keeps: the bricks it changes
 * or hasn't, and the bricks it has whose metadata it doesn't keep, which are checked once it's
 * trusted.
 */
export function reviewedApi(
  move: VersionMove,
  wiring: Wiring,
  review: GitVersionReview
): { planned: Planned[]; unkept: string[] } {
  const planned = planMove(
    move,
    wiring,
    (path) => review.bricks.find((brick) => brick.path === path)?.after
  );
  const unkept = review.bricks
    .filter(({ present, after }) => present && after === undefined)
    .map(({ path }) => path);
  return {
    planned: planned.filter(
      ({ path, change }) =>
        change !== undefined ||
        review.bricks.find((brick) => brick.path === path)?.present === false
    ),
    unkept,
  };
}

/** What follows in a move from `at`: the next brick that maps, nothing to move, or the replaces. */
export type Following =
  | { step: 'mapping'; at: number }
  | { step: 'missing' }
  | { step: 'replace'; replacements: Replacement[] };

/**
 * What follows in a move from `at`, with the replaces `mapped` already: the next brick whose API
 * the version breaks, or once none is left, the replaces, those mapped and those of the bricks
 * that move as they are, or nothing to move where the version has none of the bricks.
 */
export function following(
  planned: Planned[],
  at: number,
  mapped: Replacement[],
  wiring: Wiring
): Following {
  const i = planned.findIndex(
    (brick, index) =>
      index >= at && brick.change !== undefined && breaks(brick.change)
  );
  if (i >= 0) return { step: 'mapping', at: i };
  const moving = planned.filter(({ change }) => change !== undefined);
  if (moving.length === 0) return { step: 'missing' };
  return {
    step: 'replace',
    replacements: [
      ...mapped,
      ...moving
        .filter(({ change }) => !breaks(change!))
        .map(({ nodeIds, change }) => ({
          nodeIds,
          node: change!.next,
          mapping: mapSlots(
            wiring.nodesById[nodeIds[0]!] as FunctionNode,
            change!.next
          ),
        })),
    ],
  };
}

/** Names, joined as a sentence lists them. */
export const listText = (names: string[]): string => formatList(names);

/** A brick's plan, as a list's key: its path, and its nodes where they're planned apart. */
export const plannedKey = ({ path, nodeIds }: Planned) =>
  `${path} ${nodeIds.join()}`;

/** What the API check says of a brick of the move. */
export function apiText(
  { path: brick, from, change, flagged }: Planned,
  move: Pick<VersionMove, 'name'>
): string {
  // Where the brick's nodes are planned apart, the versions these are at
  const path =
    from === undefined
      ? brick
      : t('{path} at {versions}', { path: brick, versions: listText(from) });
  if (change === undefined) {
    return t('{version} has no {path}, so its nodes stay where they are.', { version: move.name, path });
  }
  if (!breaks(change)) return t('{path} keeps its inputs and outputs.', { path });
  const what = breakingText(change);
  return flagged
    ? t("{version} is a minor or patch version, but it {what} of {path}, which only a major version may: you'll say where its slots go.", { version: move.name, what, path })
    : t("{version} {what} of {path}: you'll say where its slots go.", { version: move.name, what, path });
}
