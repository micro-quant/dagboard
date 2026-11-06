import type {
  Edge,
  ErrorOrNamedVariableWithValues,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { Inspected } from '../../../providers/DagboardProvider/DagboardProvider.tsx';

/** A wire the panel shows: its source and target boxes, and the edge that was clicked, if one was */
export type InspectedWire = Extract<Inspected, { sourceNodeId: number }>;

type EdgeVariables = Pick<Edge, 'sourceVariableName' | 'targetVariableName'>;

/** The edges a wire draws, from its source box to its target box, in the dagboard's order */
export function wireEdgesOf(edges: Edge[], wire: InspectedWire): Edge[] {
  return edges.filter(
    (edge) =>
      edge.sourceNodeId === wire.sourceNodeId &&
      edge.targetNodeId === wire.targetNodeId
  );
}

/** The dagboard's edge that was clicked on the wire, while the dagboard still has it */
export function clickedEdge(
  edges: Edge[],
  wire: InspectedWire
): Edge | undefined {
  const { sourceNodeId, targetNodeId, edge: shown } = wire;
  if (!shown) {
    return undefined;
  }
  return edges.find(
    (e) =>
      e.sourceNodeId === sourceNodeId &&
      e.targetNodeId === targetNodeId &&
      e.sourceVariableName === shown.sourceVariableName &&
      e.targetVariableName === shown.targetVariableName
  );
}

/** An edge's tab, and its name in it: the source's output, then the target's input */
export function edgeTab(edge: EdgeVariables): string {
  return `${edge.sourceVariableName} → ${edge.targetVariableName}`;
}

/** The tab a wire's value opens on: the edge that was clicked, else the wire's first edge */
export function firstTab(wire: InspectedWire, wireEdges: Edge[]): string | null {
  if (wire.edge) {
    return edgeTab(wire.edge);
  }
  return wireEdges[0] ? edgeTab(wireEdges[0]) : null;
}

/** The source's output an edge carries, which a failed source or one not run yet doesn't have */
export function carriedValue(
  results: ErrorOrNamedVariableWithValues | undefined,
  edge: Edge
): NamedVariable | undefined {
  if (results === undefined || results.error) {
    return undefined;
  }
  return results.values.find((v) => v.name === edge.sourceVariableName);
}
