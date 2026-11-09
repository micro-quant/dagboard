// A node's status in a computation, and the nodes ready to run.

import type { AdjacencyList } from '../graph.ts';

export const READY = 0;
export const PROCESSING = 1;
export const SUCCESS = 2;
export const FAILED = 3;
export type NodeStatus = typeof READY | typeof PROCESSING | typeof SUCCESS | typeof FAILED;

// The candidates, all nodes when there are none, that are READY and whose parents have
// all succeeded. A node missing from the map is outside the scope, so it never runs.
export function findUnblockedNodes(status: Map<number, NodeStatus>, candidates: number[], parents: AdjacencyList): number[] {
  return (candidates.length === 0 ? [...status.keys()] : candidates)
    .filter((nid) => status.get(nid) === READY && (parents.get(nid) ?? []).every((p) => status.get(p) === SUCCESS))
    .sort((a, b) => a - b);
}
