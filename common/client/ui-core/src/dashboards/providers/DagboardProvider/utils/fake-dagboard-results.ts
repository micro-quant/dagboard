import { withAncestors } from "./dag-parts.ts";
import type { DagboardResults } from "./dagboard-results.ts";

/**
 * Results on demand for tests, over a backend that keeps computations and whose reads give
 * nothing: a node that a compute leaves out lacks its results, held by the computation when it
 * ran, and a read computes it again when no computation ran it.
 */
export function fakeDagboardResults(): DagboardResults {
  return {
    kept: async () => true,
    lacking: () => {
      // Whether a computation holds each node the dagboard lacks
      const held = new Map<number, boolean>();
      return {
        has: (nodeId) => held.has(nodeId),
        nodeIds: () => [...held.keys()],
        held: (nodeId) => held.get(nodeId) === true,
        answered: (nodeId) => {
          held.delete(nodeId);
        },
        noteRun: ({ dag, nodeIds, outputNodes, answered, computationUuid }) => {
          const ran = outputNodes && withAncestors(dag, outputNodes);
          return nodeIds.filter((id) => {
            if (!ran || outputNodes!.includes(id) || answered.has(id)) {
              held.delete(id);
              return false;
            }
            held.set(id, ran.has(id) && computationUuid !== undefined);
            return true;
          });
        },
        read: async (nodeIds) => ({
          read: [],
          gone: nodeIds.filter((id) => held.get(id) === false),
        }),
      };
    },
  };
}
