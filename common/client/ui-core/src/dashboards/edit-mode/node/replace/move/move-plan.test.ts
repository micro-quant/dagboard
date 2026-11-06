// What a move of a fake library's nodes plans: the bricks it moves and the versions they move
// from, the metadata its reviews keep, the API check a review shows, and what follows a brick:
// the next brick that maps, the replaces, or nothing to move.
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type {
  GitBrickVersion,
  GitVersionReview,
} from '@microquant/contracts/sources';
import type {
  FunctionNode,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { mapSlots } from '@microquant/model/dashboards/utils/slot-mapping';
import { describe, expect, it } from 'vitest';

import { functionNodeOf } from '../../function/Selection.tsx';
import {
  bricksOf,
  following,
  listText,
  planMove,
  plannedKey,
  reviewedApi,
  reviewedMetadata,
  versionsFrom,
  type Replacement,
  type VersionMove,
} from './move-plan.ts';

const REPO = 'github.com/acme/rates';
const V100 = '1'.repeat(40);
const V110 = '2'.repeat(40);
const HEAD = '3'.repeat(40);

const brick = (...inputs: string[]): FunctionMetadataJson => ({
  doc: '',
  inputs: inputs.map((name) => ({
    name,
    spec: { dataType: { scalar: 'FLOAT' } },
  })),
  outputs: [{ name: '', dataType: { scalar: 'FLOAT' } }],
});
const node = (
  commit: string,
  path: string,
  ...inputs: string[]
): FunctionNode => functionNodeOf(`${REPO}@${commit}/${path}`, brick(...inputs));

// The dagboard: fx.convert at v1.0.0 and v1.1.0, and fx.invert at v1.0.0
const INVERT = node(V100, 'fx.invert', 'x');
const NODES: Record<number, NodeType> = {
  1: node(V100, 'fx.convert', 'x', 'rate'),
  2: node(V110, 'fx.convert', 'x', 'rate'),
  3: INVERT,
};
const WIRING = { nodesById: NODES, edges: [], nodeAliases: {} };

const git = (commit: string, path: string) => ({ repo: REPO, commit, path });

// The move of all three nodes to `commit`
const moveTo = (commit: string, tag?: string): VersionMove => ({
  repo: REPO,
  commit,
  ...(tag !== undefined && { tag }),
  name: tag ?? commit.slice(0, 7),
  nodes: [
    { nodeId: 1, git: git(V100, 'fx.convert'), tag: 'v1.0.0' },
    { nodeId: 2, git: git(V110, 'fx.convert'), tag: 'v1.1.0' },
    { nodeId: 3, git: git(V100, 'fx.invert') },
  ],
  trusted: false,
});

const review = (bricks: GitBrickVersion[]): GitVersionReview => ({
  repo: REPO,
  from: V100,
  to: HEAD,
  commits: [],
  files: [],
  skipped: [],
  bricks,
});

describe("a move's bricks", () => {
  it('are its nodes by brick, in its order, but those at the version already', () => {
    expect(bricksOf(moveTo(HEAD))).toEqual([
      { path: 'fx.convert', nodeIds: [1, 2] },
      { path: 'fx.invert', nodeIds: [3] },
    ]);
    expect(bricksOf(moveTo(V110, 'v1.1.0'))).toEqual([
      { path: 'fx.convert', nodeIds: [1] },
      { path: 'fx.invert', nodeIds: [3] },
    ]);
  });

  it('move from each version its nodes are at, named by its tag or its short hash, with its bricks', () => {
    expect(versionsFrom(moveTo(HEAD))).toEqual([
      { commit: V100, name: 'v1.0.0', bricks: ['fx.convert', 'fx.invert'] },
      { commit: V110, name: 'v1.1.0', bricks: ['fx.convert'] },
    ]);
    const untagged = moveTo(HEAD);
    untagged.nodes = untagged.nodes.map(({ nodeId, git: at }) => ({
      nodeId,
      git: at,
    }));
    expect(versionsFrom(untagged).map(({ name }) => name)).toEqual([
      '1111111',
      '2222222',
    ]);
    expect(versionsFrom(moveTo(V110, 'v1.1.0')).map(({ name }) => name)).toEqual(
      ['v1.0.0']
    );
  });
});

describe("a move's reviews", () => {
  const reviews = [
    review([
      { path: 'fx.convert', present: true, after: brick('x', 'rate') },
      { path: 'fx.invert', present: false },
    ]),
    review([{ path: 'fx.scale', present: true }]),
  ];

  it('keep the metadata the repo keeps, and none for a brick the version has not', () => {
    expect(reviewedMetadata(reviews, 'fx.convert')).toEqual({
      kept: true,
      metadata: brick('x', 'rate'),
    });
    expect(reviewedMetadata(reviews, 'fx.invert')).toEqual({
      kept: true,
      metadata: undefined,
    });
  });

  it('leave the metadata of a brick the repo keeps none for, or they do not name, to the version', () => {
    expect(reviewedMetadata(reviews, 'fx.scale')).toEqual({ kept: false });
    expect(reviewedMetadata(reviews, 'fx.other')).toEqual({ kept: false });
    expect(reviewedMetadata([], 'fx.convert')).toEqual({ kept: false });
  });

  it('show the API check of the bricks the version changes or has not', () => {
    const { planned, unkept } = reviewedApi(moveTo(HEAD), WIRING, reviews[0]!);
    expect(planned.map(({ path, change }) => [path, change !== undefined])).toEqual(
      [
        ['fx.convert', true],
        ['fx.invert', false],
      ]
    );
    expect(unkept).toEqual([]);
  });

  it('check a brick whose metadata the repo keeps none of once the version is trusted', () => {
    const { planned, unkept } = reviewedApi(
      moveTo(HEAD),
      WIRING,
      review([
        { path: 'fx.convert', present: true },
        { path: 'fx.invert', present: true, after: brick('x') },
      ])
    );
    expect(planned.map(({ path }) => path)).toEqual(['fx.invert']);
    expect(unkept).toEqual(['fx.convert']);
  });
});

describe('what follows a brick of a move', () => {
  const move = moveTo(HEAD);
  // The version drops fx.convert's rate, and keeps fx.invert as it is
  const planned = planMove(move, WIRING, () => brick('x'));

  it('is the next brick whose API the version breaks', () => {
    expect(following(planned, 0, [], WIRING)).toEqual({
      step: 'mapping',
      at: 0,
    });
  });

  it('is, once none is left, the replaces mapped and those of the bricks that move as they are', () => {
    const mapped: Replacement = {
      nodeIds: [1, 2],
      node: planned[0]!.change!.next,
      mapping: { inputs: {}, outputs: {} },
    };
    const next = planned[1]!.change!.next;
    expect(following(planned, 1, [mapped], WIRING)).toEqual({
      step: 'replace',
      replacements: [
        mapped,
        {
          nodeIds: [3],
          node: next,
          mapping: mapSlots(INVERT, next),
        },
      ],
    });
  });

  it('is nothing to move where the version has none of the bricks', () => {
    const none = planMove(move, WIRING, () => undefined);
    expect(following(none, 0, [], WIRING)).toEqual({ step: 'missing' });
  });
});

describe("a move's plan", () => {
  it('is keyed by its path and its nodes, and lists versions as a sentence does', () => {
    const planned = planMove(moveTo(HEAD), WIRING, () => brick('x'));
    expect(planned.map(plannedKey)).toEqual(['fx.convert 1,2', 'fx.invert 3']);
    expect(listText(['v1.0.0', 'v1.1.0'])).toBe('v1.0.0 and v1.1.0');
  });
});
