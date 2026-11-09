// The graph's wires, from the dagboard's edges.
import type { Edge as DagboardEdge } from '@microquant/model/dashboards/types/DashboardWrapper';

import type { NodeRunState } from '../../providers/DagboardProvider/utils/runProgress.ts';
import { wireStateOf, type WireState } from '../wire-state.ts';

/** A wire of the graph, from its source's box to its target's, and their slots where it has them */
interface GraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  /** Its source's run state */
  state: WireState;
}

/**
 * The graph's wires: one for each edge, from its output slot to its input slot, or in the compact
 * graph one for each pair of connected nodes, from box to box, however many slots link
 * them. Each carries its source's run state, in the editor too: dashed and moving while
 * the source waits or runs, then green once it's done, red once it has failed, and gray while it
 * hasn't run.
 */
export function graphEdges(
  edges: DagboardEdge[],
  compact: boolean,
  nodeRunStates: Record<number, NodeRunState> = {}
): GraphEdge[] {
  const stateOf = (arc: DagboardEdge) =>
    wireStateOf(nodeRunStates[arc.sourceNodeId]);
  if (!compact) {
    return edges.map((arc, idx) => ({
      id: `${idx}`,
      source: `${arc.sourceNodeId}`,
      target: `${arc.targetNodeId}`,
      sourceHandle: arc.sourceVariableName,
      targetHandle: arc.targetVariableName,
      state: stateOf(arc),
    }));
  }
  // The nodes' one handle on each side, which has no slot
  const byPair = new Map<string, GraphEdge>();
  edges.forEach((arc) => {
    const id = `${arc.sourceNodeId}-${arc.targetNodeId}`;
    if (!byPair.has(id)) {
      byPair.set(id, {
        id,
        source: `${arc.sourceNodeId}`,
        target: `${arc.targetNodeId}`,
        state: stateOf(arc),
      });
    }
  });
  return [...byPair.values()];
}
