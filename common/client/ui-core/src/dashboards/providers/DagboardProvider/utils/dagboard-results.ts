import type { DAGJson } from "@microquant/contracts/shared/dag";

import type { ConvertedNodeResults } from "./computeDag.ts";

/**
 * Results on demand, for an edition whose backend keeps the computations it runs: a compute
 * asks only for the nodes the view shows, and the dagboard reads the others from their computation
 * once they show, or computes them again. Without it, every compute answers every node.
 */
export interface DagboardResults {
  /** Whether the backend keeps computations, so that a compute may leave nodes out of its answer. */
  kept(): Promise<boolean>;
  /** A new record of the nodes one dagboard lacks, which its store keeps. */
  lacking(): LackingResults;
}

/** A node's results, as a read gives them. */
type ReadNodeResults = { nodeId: number } & ConvertedNodeResults;

/**
 * The nodes whose results a dagboard lacks because a compute left them out of its answer. A node
 * lacks its results until a read or a compute answers it.
 */
export interface LackingResults {
  /** Whether the dagboard lacks the node's results. */
  has(nodeId: number): boolean;
  /** The nodes it lacks. */
  nodeIds(): number[];
  /** Whether a computation holds the node's results, so that a read can give them. */
  held(nodeId: number): boolean;
  /** Notes that a compute answered the node. */
  answered(nodeId: number): void;
  /**
   * Notes what the answer to a compute of `dag` left out of `nodeIds`, the nodes whose results the
   * compute decides, and returns those nodes, whose earlier results no longer hold. `outputNodes`
   * are the compute's, undefined for every node, `answered` the nodes it answered, and
   * `computationUuid` the computation it ran in.
   */
  noteRun(run: {
    dag: DAGJson;
    nodeIds: number[];
    outputNodes: number[] | undefined;
    answered: Set<number>;
    computationUuid: string | undefined;
  }): number[];
  /**
   * Reads the lacking ones of `nodeIds` from the computations that hold them, and resolves with
   * those read and those to compute again: held by none, or by a computation that's gone. Rejects
   * when a read fails otherwise.
   */
  read(nodeIds: number[]): Promise<{ read: ReadNodeResults[]; gone: number[] }>;
}
