import type { DagCompute } from "@microquant/api-core";
import type { DAGJson } from "@microquant/contracts/shared/dag";
import type {
  ErrorOrNamedVariableWithValues,
  NodeType,
} from "@microquant/model/dashboards/types/DashboardWrapper";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import { toDag } from "@microquant/model/dashboards/utils/converters/dag.converter";

import { computeDagResults } from "./computeDag.ts";

interface ComputeSingleNodeProps {
  dagCompute: DagCompute;
  node: NodeType;
  nodeId: number;
  inputs: ErrorOrNamedVariableWithValues | undefined;
}

export const computeSingleNode = async ({
  dagCompute,
  node,
  nodeId,
  inputs,
}: ComputeSingleNodeProps): Promise<{
  values: ErrorOrNamedVariableWithValues | undefined;
  results: ErrorOrNamedVariableWithValues | undefined;
}> => {
  if (inputs === undefined || inputs.error) {
    return Promise.reject(
      new Error(
        `Cannot compute node ${nodeId} because inputs are undefined or contain an error: ${inputs?.error?.msg}`,
      ),
    );
  }

  const dag = convertNodeToDagDAG(node, nodeId, inputs.values);

  return computeDagResults(dagCompute, dag, {}).then(
    ({ valuesByNodeId, resultsByNodeId }) => {
      const values = valuesByNodeId[nodeId];
      const results = resultsByNodeId[nodeId];
      return {
        values,
        results,
      };
    },
  );
};

/**
 * The DAG that computes the node alone, with its inputs as fixtures. The engines skip a node with no
 * arcs and no input fixtures, so a widget node takes each of its outputs, and a brick with no
 * inputs runs too.
 */
export function convertNodeToDagDAG(
  node: NodeType,
  nodeId: number,
  inputs: NamedVariable[],
): DAGJson {
  const dag = toDag(
    {
      [nodeId.toString()]: {
        ...node,
        inputs: node.inputs.map((input) => ({
          ...input,
          fixtureValue: inputs.find((i) => i.name === input.name)?.value,
        })),
      } as NodeType,
    },
    [],
  );
  const outputs = dag.nodes?.[nodeId]?.function?.outputs ?? [];
  if (outputs.length === 0) {
    return dag;
  }
  const sinkId = nodeId + 1;
  return {
    nodes: {
      ...dag.nodes,
      [sinkId]: {
        widget: {
          inputs: outputs.map(({ name, spec }) => ({
            name,
            spec: { dataType: spec?.dataType },
          })),
          outputs: [],
        },
      },
    },
    arcs: outputs.map(({ name }) => ({
      source: { nodeId, slotKey: name },
      target: { nodeId: sinkId, slotKey: name },
    })),
  };
}
