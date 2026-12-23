import type { DAGJson } from "@microquant/contracts/shared/dag";

// The parts of a DAG that a compute runs: what it asks for, and the nodes linked to others

/**
 * The `outputNodes` of a compute of `requestNodeIds`: the visible ones or, when none is, the
 * `fallback`, the changed widget or the refreshed node. Undefined, so that every node is
 * answered, when the compute has nothing to show.
 */
export function outputNodesOf(
  visible: number[],
  requestNodeIds: number[],
  fallback?: number,
): number[] | undefined {
  const inRequest = new Set(requestNodeIds);
  const shown = visible.filter((id) => inRequest.has(id));
  if (shown.length > 0) {
    return shown;
  }
  return fallback !== undefined && inRequest.has(fallback)
    ? [fallback]
    : undefined;
}

/** `nodeIds` and their ancestors in `dag` */
export function withAncestors(dag: DAGJson, nodeIds: number[]): Set<number> {
  return reached(dag, nodeIds, "source", "target");
}

/** `nodeIds` and their descendants in `dag` */
export function withDescendants(dag: DAGJson, nodeIds: number[]): Set<number> {
  return reached(dag, nodeIds, "target", "source");
}

function reached(
  dag: DAGJson,
  nodeIds: number[],
  to: "source" | "target",
  from: "source" | "target",
): Set<number> {
  const nextByNodeId = new Map<number, number[]>();
  (dag.arcs || []).forEach((arc) => {
    const id = arc[from]?.nodeId ?? 0;
    nextByNodeId.set(id, [
      ...(nextByNodeId.get(id) ?? []),
      arc[to]?.nodeId ?? 0,
    ]);
  });
  const found = new Set<number>();
  const toVisit = [...nodeIds];
  while (toVisit.length > 0) {
    const id = toVisit.pop()!;
    if (!found.has(id)) {
      found.add(id);
      toVisit.push(...(nextByNodeId.get(id) ?? []));
    }
  }
  return found;
}

/** The part of `dag` that computes `nodeIds`: them and their ancestors, and the arcs between them */
export function computingDag(dag: DAGJson, nodeIds: number[]): DAGJson {
  const kept = withAncestors(dag, nodeIds);
  return {
    arcs: (dag.arcs || []).filter(
      (arc) =>
        kept.has(arc.source?.nodeId ?? 0) && kept.has(arc.target?.nodeId ?? 0),
    ),
    nodes: Object.fromEntries(
      Object.entries(dag.nodes || {}).filter(([id]) => kept.has(parseInt(id))),
    ),
  };
}
