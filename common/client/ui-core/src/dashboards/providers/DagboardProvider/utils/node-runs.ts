import type { DAGJson } from "@microquant/contracts/shared/dag";
import type { ValueMapJson } from "@microquant/contracts/shared/wire_types";

/**
 * What each node of the dagboard's whole `dag` is computed from, by node id: its brick or widget
 * with its inputs and outputs, the arcs into it, and its widget's values in `fixtures`. A node
 * whose results came from what it's computed from now is up to date.
 */
export function nodeIdentities(
  dag: DAGJson,
  fixtures: Record<string, ValueMapJson>,
): Map<number, string> {
  const arcsInto = new Map<number, string[]>();
  (dag.arcs || []).forEach((arc) => {
    const id = arc.target?.nodeId ?? 0;
    arcsInto.set(id, [...(arcsInto.get(id) ?? []), JSON.stringify(arc)]);
  });
  return new Map(
    Object.entries(dag.nodes || {}).map(([idStr, node]) => {
      const id = parseInt(idStr);
      return [
        id,
        JSON.stringify([
          node,
          (arcsInto.get(id) ?? []).sort(),
          fixtures[idStr] ?? null,
        ]),
      ];
    }),
  );
}

/** The nodes of `identities` that `ran`, what each node's last results came from, doesn't match. */
export function notRunNodeIds(
  identities: Map<number, string>,
  ran: Map<number, string>,
): number[] {
  return [...identities]
    .filter(([id, identity]) => ran.get(id) !== identity)
    .map(([id]) => id);
}
