// What the first-app tutorial's steps read from the dagboard: which nodes there are, which feed
// which, and whether a chart shows what the bricks computed.
import type {
  Edge,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { FirstAppState } from './types.ts';

export const idsOf = (state: FirstAppState, type: NodeType['type']): number[] =>
  Object.entries(state.nodesById)
    .filter(([, node]) => node.type === type)
    .map(([id]) => Number(id));

const hasValue = (value: unknown) =>
  value !== undefined &&
  value !== null &&
  value !== '' &&
  !(Array.isArray(value) && value.length === 0);

/**
 * Whether each of the node's inputs without a default has a value: a wire into it, or one typed,
 * so that it can compute.
 */
function inputsSet(
  nodeId: number,
  node: NodeType,
  edges: Edge[]
): boolean {
  return node.inputs.every(
    ({ name, defaultValue, fixtureValue }) =>
      defaultValue !== undefined ||
      hasValue(fixtureValue) ||
      edges.some(
        (edge) =>
          edge.targetNodeId === nodeId && edge.targetVariableName === name
      )
  );
}

/** The nodes of type `to` that a node of type `from` feeds, and whose inputs are all set */
export function fed(
  state: FirstAppState,
  from: NodeType['type'],
  to: NodeType['type']
): number[] {
  return idsOf(state, to).filter(
    (id) =>
      inputsSet(id, state.nodesById[id]!, state.edges) &&
      state.edges.some(
        (edge) =>
          edge.targetNodeId === id &&
          state.nodesById[edge.sourceNodeId]?.type === from
      )
  );
}

/** A chart that a brick feeds, whatever it shows yet */
export const hasChart = (state: FirstAppState) =>
  fed(state, 'function', 'vizWidget').length > 0;

/** A chart that a brick feeds, which shows what the bricks computed */
export const chartShows = (state: FirstAppState) =>
  fed(state, 'function', 'vizWidget').some((id) => {
    const shown = state.valuesByNodeId[id];
    return (
      shown !== undefined &&
      shown.error === undefined &&
      shown.values.some(({ value }) => hasValue(value))
    );
  });
