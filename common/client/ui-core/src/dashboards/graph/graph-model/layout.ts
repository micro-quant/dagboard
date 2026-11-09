// The read-only graph's layout.
import type {
  Edge as DagboardEdge,
  NodeType as DagboardNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';

import { COLUMN_GAP, ROW_GAP, type BoxSize } from '../runtime-box.ts';
import type { XYPosition } from './position.ts';
import { dfsTraversal, sortNodes } from './traversal.ts';

/**
 * Where the read-only graph's layout puts each box's top left corner: a column for each
 * depth, from the inputs on the left, each as wide as its widest box, with its boxes one under
 * another by their sizes, and centred on the tallest column, so no box overlaps another.
 */
export function runtimePositions(
  nodes: Record<number, DagboardNode>,
  edges: DagboardEdge[],
  sizeOf: (node: DagboardNode) => BoxSize
): Record<number, XYPosition> {
  const knownEdges = edges.filter(
    (edge) => nodes[edge.sourceNodeId] && nodes[edge.targetNodeId]
  );
  const byDepth: number[][] = [];
  sortNodes(dfsTraversal(nodes, knownEdges), knownEdges).forEach(
    ({ nodeId, depth }) => (byDepth[depth] ??= []).push(nodeId)
  );
  const columns = byDepth.filter((ids) => ids !== undefined);
  const size = (nodeId: number) => sizeOf(nodes[nodeId]!);
  const columnHeight = (ids: number[]) =>
    ids.reduce((sum, id) => sum + size(id).height, 0) +
    ROW_GAP * (ids.length - 1);
  const tallest = Math.max(0, ...columns.map(columnHeight));

  const positions: Record<number, XYPosition> = {};
  let x = 0;
  columns.forEach((ids) => {
    let y = (tallest - columnHeight(ids)) / 2;
    ids.forEach((nodeId) => {
      positions[nodeId] = { x, y };
      y += size(nodeId).height + ROW_GAP;
    });
    x += Math.max(...ids.map((id) => size(id).width)) + COLUMN_GAP;
  });
  return positions;
}
