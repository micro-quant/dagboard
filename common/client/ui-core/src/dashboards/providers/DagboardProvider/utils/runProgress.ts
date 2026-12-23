import type { DAGJson } from "@microquant/contracts/shared/dag";

/** Where a node stands in the last run of its dagboard that included it */
export type NodeRunState =
  | "queued"
  | "running"
  | "done"
  | "failed"
  | "cancelled";

/** How a run ended: `failed` when the backend failed the call, not when a node failed */
export type RunOutcome = "done" | "failed" | "cancelled";

/**
 * The state of each node of a run's request, from the results the stream has yielded so far. No
 * engine reports a node's start, so queued and running are inferred:
 * - a node is running once every parent in the request has finished, and queued until then, so a
 *   node that waits for one of the backend's slots or workers shows as running;
 * - a node with no result of its own counts as done once a node that depends on it is done, as
 *   with `output_nodes`, or when the run ends without an error.
 *
 * A failed node marks nothing done: the engines report the nodes that fail validation before they
 * compute anything.
 */
export class RunProgress {
  /** The nodes of the request */
  readonly nodeIds: number[];
  private readonly parentsByNodeId = new Map<number, number[]>();
  private readonly finished = new Map<number, "done" | "failed">();

  constructor(dag: DAGJson) {
    this.nodeIds = Object.keys(dag?.nodes || {}).map((id) => parseInt(id));
    this.nodeIds.forEach((id) => this.parentsByNodeId.set(id, []));
    (dag?.arcs || []).forEach((arc) => {
      const source = arc.source?.nodeId ?? 0;
      const parents = this.parentsByNodeId.get(arc.target?.nodeId ?? 0);
      if (
        parents &&
        this.parentsByNodeId.has(source) &&
        !parents.includes(source)
      ) {
        parents.push(source);
      }
    });
  }

  /** Records a node's results. Results for nodes the request lacks are left out. */
  finish(nodeId: number, failed: boolean): void {
    if (!this.parentsByNodeId.has(nodeId)) {
      return;
    }
    this.finished.set(nodeId, failed ? "failed" : "done");
    if (!failed) {
      this.markAncestorsDone(nodeId);
    }
  }

  /** Each node's state, with the nodes that haven't finished ending as the run did */
  states(outcome?: RunOutcome): Record<number, NodeRunState> {
    const states: Record<number, NodeRunState> = {};
    this.nodeIds.forEach((id) => {
      const finished = this.finished.get(id);
      if (finished) {
        states[id] = finished;
      } else if (outcome) {
        states[id] = outcome;
      } else {
        states[id] = this.parentsByNodeId
          .get(id)!
          .every((parent) => this.finished.has(parent))
          ? "running"
          : "queued";
      }
    });
    return states;
  }

  private markAncestorsDone(nodeId: number): void {
    const toVisit = [...this.parentsByNodeId.get(nodeId)!];
    const visited = new Set<number>();
    while (toVisit.length > 0) {
      const id = toVisit.pop()!;
      if (visited.has(id)) {
        continue;
      }
      visited.add(id);
      if (!this.finished.has(id)) {
        this.finished.set(id, "done");
      }
      toVisit.push(...this.parentsByNodeId.get(id)!);
    }
  }
}
