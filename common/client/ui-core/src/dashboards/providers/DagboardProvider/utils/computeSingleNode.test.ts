import type { DagCompute } from "@microquant/api-core";
import type { ComputeRequestJson } from "@microquant/contracts/shared/dag";
import type { FunctionNode } from "@microquant/model/dashboards/types/DashboardWrapper";
import { describe, expect, test } from "vitest";

import { computeSingleNode, convertNodeToDagDAG } from "./computeSingleNode.ts";

// A brick that loads its data itself, with no inputs, and two outputs
const LOADER: FunctionNode = {
  type: "function",
  functionId: "test.shared/examples/v01.sample.prices",
  inputs: [],
  outputs: [
    { name: "prices", type: "float", container: "series" },
    { name: "count", type: "int", container: "scalar" },
  ],
  settings: [],
  doc: "",
};

// A brick with one input
const SCALER: FunctionNode = {
  ...LOADER,
  functionId: "test.shared/examples/v01.scale",
  inputs: [{ name: "x", type: "float", container: "scalar" }],
  outputs: [{ name: "", type: "float", container: "scalar" }],
};

describe("computing a node alone", () => {
  test("gives a brick with no inputs a widget that takes each output, so the engines run it", () => {
    const dag = convertNodeToDagDAG(LOADER, 4, []);
    expect(Object.keys(dag.nodes ?? {})).toEqual(["4", "5"]);
    expect(dag.nodes?.[5]?.widget?.inputs?.map((i) => i.name)).toEqual([
      "prices",
      "count",
    ]);
    expect(dag.nodes?.[5]?.widget?.inputs?.map((i) => i.spec)).toEqual(
      dag.nodes?.[4]?.function?.outputs?.map((o) => ({
        dataType: o.spec?.dataType,
      })),
    );
    expect(dag.arcs).toEqual([
      {
        source: { nodeId: 4, slotKey: "prices" },
        target: { nodeId: 5, slotKey: "prices" },
      },
      {
        source: { nodeId: 4, slotKey: "count" },
        target: { nodeId: 5, slotKey: "count" },
      },
    ]);
  });

  test("keeps a brick's inputs as fixtures, and answers with the brick's results", async () => {
    const requests: ComputeRequestJson[] = [];
    const dagCompute = {
      compute: async (req: ComputeRequestJson) => {
        requests.push(req);
        return {
          results: [
            {
              id: 2,
              inputs: {
                items: [{ name: "x", value: { scalar: { float: 3 } } }],
              },
              results: {
                items: [{ name: "", value: { scalar: { float: 6 } } }],
              },
            },
            { id: 3 },
          ],
        };
      },
    } as unknown as DagCompute;

    const { results } = await computeSingleNode({
      dagCompute,
      node: SCALER,
      nodeId: 2,
      inputs: {
        values: [{ name: "x", type: "float", container: "scalar", value: 3 }],
      },
    });

    expect(
      requests[0]?.dag?.nodes?.[2]?.function?.inputs?.[0]?.spec?.fixture,
    ).toEqual({ scalar: { float: 3 } });
    expect(requests[0]?.dag?.arcs).toHaveLength(1);
    expect(results?.values).toEqual([
      { name: "", type: "float", container: "scalar", value: 6 },
    ]);
  });
});
