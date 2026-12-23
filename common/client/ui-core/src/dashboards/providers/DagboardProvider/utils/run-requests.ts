import type {
  ComputeRequestJson,
  DAGJson,
  DagResultsJson,
} from "@microquant/contracts/shared/dag";
import type { ValueMapJson } from "@microquant/contracts/shared/wire_types";
import type { DashboardWrapper } from "@microquant/model/dashboards/types/DashboardWrapper";
import { toWireTypesNamedValue } from "@microquant/model/dashboards/utils/converters/wire-types-named-value-converter";

import {
  ERROR_CODE_UNREADABLE_RESULT,
  nodeResultsConverter,
  type ConvertedNodeResults,
} from "./computeDag.ts";
import { withDescendants } from "./dag-parts.ts";

// What a run of a dagboard's DAG asks the backend for, and which of the DAG's nodes its answer
// decides

/** The brick of each function node of `dag`, by node id */
export function functionIdsOf(dag: DAGJson): Record<number, string> {
  return Object.entries(dag?.nodes || {}).reduce(
    (m: Record<number, string>, [nodeIdStr, node]) => {
      if (node.function !== undefined) {
        m[parseInt(nodeIdStr)] = node.function.functionId || "";
      }
      return m;
    },
    {},
  );
}

/** The widgets' values in `dag`, as its output fixtures */
export function widgetFixtures(
  dag: DAGJson,
  widgetValuesById: DashboardWrapper["widgetValuesById"],
): Record<string, ValueMapJson> {
  return Object.keys(dag.nodes || []).reduce(
    (m: Record<string, ValueMapJson>, widgetIdStr) => {
      const values = widgetValuesById[parseInt(widgetIdStr)];
      if (values) {
        m[widgetIdStr] = { items: values.map(toWireTypesNamedValue) };
      }
      return m;
    },
    {},
  );
}

/**
 * The snapshot's results of the nodes in `dag`, converted with its slot types, or none when they
 * can't be: a snapshot is shown whole or not at all, and the run that follows computes the nodes.
 */
export function snapshotResults(
  dag: DAGJson,
  snapshot: DagResultsJson,
): Record<number, ConvertedNodeResults> {
  const convert = nodeResultsConverter(dag);
  try {
    return (snapshot.results || []).reduce(
      (m: Record<number, ConvertedNodeResults>, result) => {
        const nodeId = result.id ?? 0;
        if (dag.nodes?.[nodeId] !== undefined) {
          const converted = convert(result);
          const unreadable = [converted.values, converted.results].find(
            (v) => v.error?.code === ERROR_CODE_UNREADABLE_RESULT,
          );
          if (unreadable !== undefined) {
            throw new Error(unreadable.error!.msg);
          }
          m[nodeId] = converted;
        }
        return m;
      },
      {},
    );
  } catch (e) {
    console.error("Error reading the dagboard snapshot", e);
    return {};
  }
}

/** The nodes of `dag` other than `nodeIds` */
export function otherNodeIds(dag: DAGJson, nodeIds: number[]): number[] {
  return Object.keys(dag.nodes || {})
    .map((id) => parseInt(id))
    .filter((id) => !nodeIds.includes(id));
}

/**
 * The roots of a refresh of `nodeId`, or of the whole dagboard when it's undefined: a whole
 * refresh runs every brick of `dag` again.
 */
export function refreshRoots(dag: DAGJson, nodeId?: number): number[] {
  return nodeId !== undefined
    ? [nodeId]
    : Object.keys(functionIdsOf(dag)).map((id) => parseInt(id));
}

/**
 * The request of a compute of `dag`. A request with `subdagRoots` runs those nodes again and names
 * the last computation, `knownComputationUuid`, for the results of the others.
 */
export function computeRequestOf({
  dag,
  outputFixtures,
  outputNodes,
  subdagRoots,
  knownComputationUuid,
}: {
  dag: DAGJson;
  outputFixtures: Record<string, ValueMapJson>;
  outputNodes?: number[];
  subdagRoots?: number[];
  knownComputationUuid?: string;
}): ComputeRequestJson {
  return {
    dag,
    outputFixtures,
    ...(outputNodes ? { outputNodes } : {}),
    ...(subdagRoots?.length ? { subdagRoots } : {}),
    ...(subdagRoots && knownComputationUuid ? { knownComputationUuid } : {}),
  };
}

/**
 * The nodes whose results a compute of `dag` decides: `decidesNodeIds` when given, or else the
 * `subdagRoots` and their descendants, or else every node of the request, `requestNodeIds`.
 */
export function decidedNodeIds(
  dag: DAGJson,
  requestNodeIds: number[],
  subdagRoots?: number[],
  decidesNodeIds?: number[],
): number[] {
  return (
    decidesNodeIds ??
    (subdagRoots?.length
      ? [...withDescendants(dag, subdagRoots)]
      : requestNodeIds)
  );
}

/**
 * The nodes below the `answered` ones in `dag` that a run which stopped didn't reach. Their
 * results no longer follow from what their parents give them.
 */
export function unreachedBelow(dag: DAGJson, answered: Set<number>): number[] {
  return [...withDescendants(dag, [...answered])].filter(
    (nodeId) => !answered.has(nodeId),
  );
}
