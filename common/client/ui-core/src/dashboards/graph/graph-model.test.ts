import type {
  Edge,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { getMockMMDashboardWrapper } from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/market-movers/getMockMMDashboardWrapper';
import { describe, expect, test } from 'vitest';

import type { NodeRunState } from '../providers/DagboardProvider/utils/runProgress.ts';
import { connectionRefusal } from './connections.ts';
import {
  dfsTraversal,
  graphEdges,
  runtimePositions,
  type AdditionalNodeProps,
} from './graph-model.ts';
import {
  BOX_HEAD,
  COLUMN_GAP,
  ROW_GAP,
  runtimeBoxSize,
} from './runtime-box.ts';
import { getAdditionalProps } from './stored-layout.ts';
import {
  WIRE_STATE_LABELS,
  wireLook,
  wireStateOf,
  type WireState,
} from './wire-state.ts';

function slot(name: string, type: 'int' | 'string' = 'int'): NamedVariable {
  return { name, type, container: 'scalar' } as NamedVariable;
}

// A function node with inputs i0, i1, ... and outputs o0, o1, ...
function fnNode(inputs: number, outputs: number): NodeType {
  return {
    type: 'function',
    functionId: 'test/fns.f',
    inputs: Array.from({ length: inputs }, (_, i) => slot(`i${i}`)),
    outputs: Array.from({ length: outputs }, (_, i) => slot(`o${i}`)),
    settings: [],
  };
}

function edge(
  sourceNodeId: number,
  targetNodeId: number,
  targetVariableName = 'i0'
): Edge {
  return {
    sourceNodeId,
    sourceVariableName: 'o0',
    targetNodeId,
    targetVariableName,
  };
}

function positionsOf(nodesById: Record<number, NodeType>, edges: Edge[]) {
  const props = getAdditionalProps(nodesById, edges, {});
  Object.values(props).forEach((p) => {
    expect(p.targetPosition).toBe('left');
    expect(p.sourcePosition).toBe('right');
  });
  return Object.fromEntries(
    Object.entries(props).map(([nodeId, p]) => [
      nodeId,
      [p.position.x, p.position.y],
    ])
  );
}

// Acyclic: two roots, shared descendants, a shortcut edge, two edges between the same nodes and
// an isolated node
const diamondNodes: Record<number, NodeType> = {
  10: fnNode(0, 2),
  2: fnNode(1, 1),
  3: fnNode(2, 1),
  4: fnNode(1, 1),
  5: fnNode(2, 1),
  6: fnNode(1, 2),
  7: fnNode(3, 0),
  8: fnNode(1, 0),
  9: fnNode(0, 0),
};
const diamondEdges: Edge[] = [
  edge(10, 3),
  edge(2, 3, 'i1'),
  edge(10, 4),
  edge(3, 5),
  edge(4, 5, 'i1'),
  edge(3, 6),
  edge(5, 7),
  edge(6, 7, 'i1'),
  { ...edge(6, 7, 'i2'), sourceVariableName: 'o1' },
  edge(2, 8),
  edge(10, 7, 'i0'),
];

describe('connectionRefusal', () => {
  const nodesById = { 1: fnNode(1, 1), 2: fnNode(1, 1), 3: fnNode(1, 1) };
  const edges = [edge(1, 2), edge(2, 3)];

  test('accepts a connection between matching slots', () => {
    expect(connectionRefusal(nodesById, [edge(1, 2)], edge(1, 3))).toBe(
      undefined
    );
  });

  test('refuses slots whose data types differ', () => {
    const nodes = {
      ...nodesById,
      3: { ...fnNode(0, 0), inputs: [slot('i0', 'string')] },
    };
    expect(connectionRefusal(nodes, [], edge(1, 3))?.title).toBe(
      'Data type mismatch'
    );
  });

  test('refuses a connection that closes a cycle', () => {
    expect(connectionRefusal(nodesById, edges, edge(3, 1))?.title).toBe(
      'Cycle not allowed'
    );
    expect(connectionRefusal(nodesById, edges, edge(2, 1))?.title).toBe(
      'Cycle not allowed'
    );
  });

  test('refuses a connection from a node to itself', () => {
    expect(connectionRefusal(nodesById, [], edge(2, 2))?.title).toBe(
      'Cycle not allowed'
    );
  });

  test('accepts a connection that skips ahead in the same direction', () => {
    expect(connectionRefusal(nodesById, edges, edge(1, 3))).toBe(undefined);
  });

  test('terminates when the stored edges already have a cycle', () => {
    const cyclic = [edge(1, 2), edge(2, 1)];
    expect(connectionRefusal(nodesById, cyclic, edge(3, 1))).toBe(undefined);
    expect(connectionRefusal(nodesById, cyclic, edge(2, 3))).toBe(undefined);
    expect(connectionRefusal(nodesById, cyclic, edge(1, 2))?.title).toBe(
      'Cycle not allowed'
    );
  });
});

describe('dfsTraversal', () => {
  test('orders and ranks an acyclic graph as before', () => {
    expect(dfsTraversal(diamondNodes, diamondEdges)).toEqual([
      { nodeId: 2, depth: 0 },
      { nodeId: 3, depth: 1 },
      { nodeId: 5, depth: 2 },
      { nodeId: 7, depth: 3 },
      { nodeId: 6, depth: 2 },
      { nodeId: 8, depth: 1 },
      { nodeId: 9, depth: 0 },
      { nodeId: 10, depth: 0 },
      { nodeId: 4, depth: 1 },
    ]);
  });

  test('terminates on a cycle reachable from a root, and places every node', () => {
    const nodesById = { 1: fnNode(0, 1), 2: fnNode(1, 1), 3: fnNode(1, 1) };
    const traversal = dfsTraversal(nodesById, [
      edge(1, 2),
      edge(2, 3),
      edge(3, 2),
    ]);
    expect(traversal).toEqual([
      { nodeId: 1, depth: 0 },
      { nodeId: 2, depth: 1 },
      { nodeId: 3, depth: 2 },
    ]);
  });

  test('places the nodes of a cycle with no root, and the nodes after it', () => {
    const nodesById = {
      1: fnNode(1, 1),
      2: fnNode(1, 1),
      3: fnNode(1, 1),
      4: fnNode(1, 0),
    };
    const traversal = dfsTraversal(nodesById, [
      edge(1, 2),
      edge(2, 3),
      edge(3, 1),
      edge(3, 4),
    ]);
    expect(traversal).toEqual([
      { nodeId: 1, depth: 0 },
      { nodeId: 2, depth: 1 },
      { nodeId: 3, depth: 2 },
      { nodeId: 4, depth: 3 },
    ]);
  });

  test('terminates on a node linked to itself', () => {
    expect(dfsTraversal({ 1: fnNode(1, 1) }, [edge(1, 1)])).toEqual([
      { nodeId: 1, depth: 0 },
    ]);
  });
});

describe('getAdditionalProps', () => {
  test('lays out an acyclic graph as before', () => {
    expect(positionsOf(diamondNodes, diamondEdges)).toEqual({
      2: [-150, 285],
      3: [290, 0],
      4: [290, 285],
      5: [730, 0],
      6: [730, 285],
      7: [1170, 0],
      8: [290, 529],
      9: [-150, 529],
      10: [-150, 0],
    });
  });

  test('lays out the Market Movers dagboard as before', () => {
    const { nodesById, edges } = getMockMMDashboardWrapper('Market Movers');
    expect(positionsOf(nodesById, edges)).toEqual({
      1: [-150, 285],
      6: [1170, 0],
      8: [3370, 1019],
      10: [3810, 367],
      12: [3810, 0],
      14: [3810, 734],
      18: [-150, 0],
      19: [2490, 0],
      22: [730, 0],
      23: [290, 0],
      24: [2050, 0],
      25: [3370, 367],
      26: [3370, 0],
      27: [3370, 734],
      28: [2930, 0],
      29: [1610, 0],
    });
  });

  test('gives every node of a cyclic graph a position', () => {
    const nodesById = {
      1: fnNode(0, 1),
      2: fnNode(1, 1),
      3: fnNode(1, 1),
      4: fnNode(1, 1),
      5: fnNode(1, 1),
    };
    const positions = positionsOf(nodesById, [
      edge(1, 2),
      edge(2, 3),
      edge(3, 2),
      edge(4, 5),
      edge(5, 4),
    ]);
    expect(Object.keys(positions)).toEqual(['1', '2', '3', '4', '5']);
    Object.values(positions)
      .flat()
      .forEach((coordinate) => expect(Number.isFinite(coordinate)).toBe(true));
  });

  test('ignores edges to or from a node that is not in the dagboard', () => {
    const nodesById = { 1: fnNode(0, 1), 2: fnNode(1, 1) };
    expect(
      positionsOf(nodesById, [edge(1, 2), edge(99, 2), edge(2, 98)])
    ).toEqual(positionsOf(nodesById, [edge(1, 2)]));
  });
});

describe('getAdditionalProps, as the view measures the boxes', () => {
  // Three nodes with no edges, one under another in the first column
  const column = { 1: fnNode(0, 1), 2: fnNode(0, 1), 3: fnNode(0, 1) };
  const ys = (props: Record<number, AdditionalNodeProps>) =>
    Object.fromEntries(
      Object.entries(props).map(([nodeId, p]) => [nodeId, p.position.y])
    );
  // The column's nodes from the top, as the layout places them
  const placed = getAdditionalProps(column, [], {});
  const [top, middle, bottom] = Object.keys(placed)
    .map(Number)
    .sort((a, b) => placed[a]!.position.y - placed[b]!.position.y) as [
    number,
    number,
    number,
  ];
  // The top box is far taller than the estimate of a box with one slot, 224
  const tall = (nodeId: number) => (nodeId === top ? 600 : undefined);

  test('places a node below a box as tall as the view measured it', () => {
    expect(placed[top]!.auto).toBe(true);
    expect(ys(getAdditionalProps(column, [], {}, tall))).toEqual({
      [top]: 0,
      [middle]: 620,
      [bottom]: 864,
    });
  });

  test('moves the nodes it placed down off a box taller than it placed them for', () => {
    const settled = getAdditionalProps(column, [], placed, tall);
    expect(ys(settled)).toEqual({ [top]: 0, [middle]: 620, [bottom]: 864 });
    expect(settled[middle]!.auto).toBe(true);
    // and no farther, once they are clear of it
    expect(getAdditionalProps(column, [], settled, tall)).toEqual(settled);
  });

  test('keeps a box where the user put it, and those it placed below one the user put', () => {
    const { auto: _auto, ...moved } = placed[top]!;
    const settled = getAdditionalProps(
      column,
      [],
      { ...placed, [top]: moved },
      tall
    );
    expect(ys(settled)).toEqual(ys(placed));
    expect(settled[top]).toEqual(moved);
    // Moving the middle node keeps the bottom one where it is
    const { auto: _middle, ...middleMoved } = placed[middle]!;
    expect(
      ys(
        getAdditionalProps(
          column,
          [],
          {
            ...placed,
            [middle]: { ...middleMoved, position: { x: 600, y: 0 } },
          },
          (nodeId) => (nodeId === middle ? 600 : undefined)
        )
      )
    ).toEqual({ ...ys(placed), [middle]: 0 });
  });

  test('moves nothing while the boxes are no taller than it placed them for', () => {
    expect(getAdditionalProps(column, [], placed, () => 100)).toEqual(placed);
  });
});

describe('graphEdges', () => {
  test('gives a wire for each edge, from its output slot to its input slot', () => {
    const wires = graphEdges(diamondEdges, false);
    expect(
      wires.map((w) => [w.source, w.sourceHandle, w.target, w.targetHandle])
    ).toEqual(
      diamondEdges.map((e) => [
        `${e.sourceNodeId}`,
        e.sourceVariableName,
        `${e.targetNodeId}`,
        e.targetVariableName,
      ])
    );
  });

  test('gives the compact graph one wire for each pair of connected nodes, box to box', () => {
    const wires = graphEdges(diamondEdges, true);
    // 6 to 7 has two edges above, from o0 to i1 and from o1 to i2
    expect(wires.map((w) => [w.source, w.target])).toEqual([
      ['10', '3'],
      ['2', '3'],
      ['10', '4'],
      ['3', '5'],
      ['4', '5'],
      ['3', '6'],
      ['5', '7'],
      ['6', '7'],
      ['2', '8'],
      ['10', '7'],
    ]);
    expect(new Set(wires.map((w) => w.id)).size).toBe(wires.length);
    // to the nodes' one handle on each side, which has no id
    wires.forEach((w) => {
      expect(w.sourceHandle).toBeUndefined();
      expect(w.targetHandle).toBeUndefined();
    });
  });
});

describe('runtimePositions', () => {
  const { nodesById: mmNodes, edges: mmEdges } =
    getMockMMDashboardWrapper('Market Movers');

  // Each box where the layout puts it, at the size it draws at
  function boxesOf(
    nodesById: Record<number, NodeType>,
    edges: Edge[],
    compact: boolean
  ) {
    const sizeOf = (node: NodeType) => runtimeBoxSize(node, compact);
    const positions = runtimePositions(nodesById, edges, sizeOf);
    expect(Object.keys(positions)).toEqual(Object.keys(nodesById));
    return Object.entries(positions).map(([nodeId, position]) => ({
      nodeId: parseInt(nodeId),
      ...position,
      ...sizeOf(nodesById[parseInt(nodeId)]!),
    }));
  }

  // How far apart two boxes are, across and down; both are negative when they overlap
  const apart = (
    a: ReturnType<typeof boxesOf>[number],
    b: ReturnType<typeof boxesOf>[number]
  ) => ({
    across: Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width)),
    down: Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height)),
  });

  test.each([
    ['diamond', diamondNodes, diamondEdges],
    ['Market Movers', mmNodes, mmEdges],
  ] as const)(
    "keeps the %s graph's boxes apart by the gaps, compact and with their slots",
    (_name, nodesById, edges) => {
      [true, false].forEach((compact) => {
        const boxes = boxesOf(nodesById, edges, compact);
        boxes.forEach((a, i) =>
          boxes.slice(i + 1).forEach((b) => {
            const { across, down } = apart(a, b);
            expect(
              across >= COLUMN_GAP || down >= ROW_GAP,
              `${a.nodeId} and ${b.nodeId}, compact: ${compact}`
            ).toBe(true);
          })
        );
      });
    }
  );

  test("puts each edge's source in a column left of its target's", () => {
    [
      [diamondNodes, diamondEdges],
      [mmNodes, mmEdges],
    ].forEach(([nodesById, edges]) => {
      const x = Object.fromEntries(
        boxesOf(
          nodesById as Record<number, NodeType>,
          edges as Edge[],
          false
        ).map((box) => [box.nodeId, box.x])
      );
      (edges as Edge[]).forEach((e) =>
        expect(x[e.sourceNodeId]!).toBeLessThan(x[e.targetNodeId]!)
      );
    });
  });

  test("gives a box with more slots more room, so the full view's taller boxes still don't overlap", () => {
    const compact = runtimeBoxSize(fnNode(3, 1), true);
    const slots = runtimeBoxSize(fnNode(3, 1), false);
    expect(slots.height).toBeGreaterThan(compact.height);
    expect(runtimeBoxSize(fnNode(1, 3), false)).toEqual(slots);
    // the full view's head is taller than a compact chip
    expect(runtimeBoxSize(fnNode(0, 0), false).height).toBe(BOX_HEAD);
    expect(compact.height).toBeLessThan(BOX_HEAD);
  });

  test('gives every node of a cyclic graph a position', () => {
    const nodesById = { 1: fnNode(0, 1), 2: fnNode(1, 1), 3: fnNode(1, 1) };
    boxesOf(nodesById, [edge(1, 2), edge(2, 3), edge(3, 2)], false).forEach(
      (box) => {
        expect(Number.isFinite(box.x)).toBe(true);
        expect(Number.isFinite(box.y)).toBe(true);
      }
    );
  });
});

describe("graphEdges's run states", () => {
  // The diamond's sources, in each state, and 6 before any run
  const nodeRunStates: Record<number, NodeRunState> = {
    10: 'done',
    2: 'failed',
    3: 'running',
    4: 'queued',
    5: 'cancelled',
  };
  const expected: Record<string, WireState> = {
    '10': 'done',
    '2': 'failed',
    '3': 'running',
    '4': 'queued',
    '5': 'idle',
    '6': 'idle',
  };

  test.each([
    ['the compact graph', true],
    ['the full view and the editor', false],
  ])("gives each wire of %s its source's state", (_, compact) => {
    const wires = graphEdges(diamondEdges, compact, nodeRunStates);
    expect(wires.length).toBeGreaterThan(0);
    wires.forEach((w) => expect(w.state).toBe(expected[w.source]));
    // every state, from each source
    expect(new Set(wires.map((w) => w.state))).toEqual(
      new Set(['done', 'failed', 'running', 'queued', 'idle'])
    );
  });

  test('draws a waiting or running wire dashed and moving, a done one green, a failed one red and wider, and the rest gray', () => {
    expect(wireLook('queued')).toEqual({
      animated: true,
      style: {
        strokeWidth: 2,
        stroke: 'var(--mq-graph-wire-queued, var(--mantine-color-gray-6))',
      },
    });
    expect(wireLook('running')).toEqual({
      animated: true,
      style: {
        strokeWidth: 2,
        stroke: 'var(--mq-graph-wire-running, var(--mantine-color-orange-8))',
      },
    });
    expect(wireLook('done')).toEqual({
      animated: false,
      style: {
        strokeWidth: 2,
        stroke: 'var(--mq-graph-wire-done, var(--mantine-color-green-8))',
      },
    });
    expect(wireLook('failed')).toEqual({
      animated: false,
      style: {
        strokeWidth: 3,
        stroke: 'var(--mq-graph-wire-failed, var(--mantine-color-red-6))',
      },
    });
    expect(wireLook('idle')).toEqual({
      animated: false,
      style: {
        strokeWidth: 2,
        stroke: 'var(--mq-graph-wire-idle, var(--mantine-color-gray-6))',
      },
    });
  });

  test('says each state in words, a cancelled source as not run', () => {
    expect(wireStateOf(undefined)).toBe('idle');
    expect(wireStateOf('cancelled')).toBe('idle');
    expect(wireStateOf('failed')).toBe('failed');
    expect(WIRE_STATE_LABELS).toEqual({
      queued: 'Queued',
      running: 'Running',
      done: 'Done',
      failed: 'Failed',
      idle: 'Not run',
    });
  });

  test('without run states, draws every wire as not run', () => {
    graphEdges(diamondEdges, true).forEach((w) =>
      expect(w.state).toBe('idle')
    );
  });
});
