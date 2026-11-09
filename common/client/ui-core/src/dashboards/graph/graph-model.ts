// What the graph draws, from the dagboard: its boxes' data, its wires and the read-only graph's
// layout.
export type {
  XYPosition,
  AdditionalNodeProps,
} from './graph-model/position.ts';
export {
  constructBoxData,
  computeErrorsOf,
  type NodeType,
  type NodeHighlight,
  type BoxData,
} from './graph-model/box-data.ts';
export { graphEdges } from './graph-model/edges.ts';
export { runtimePositions } from './graph-model/layout.ts';
export { sortNodes, dfsTraversal } from './graph-model/traversal.ts';
