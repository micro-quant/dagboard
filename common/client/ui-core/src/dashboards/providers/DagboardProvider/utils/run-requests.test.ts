import type { DAGJson } from "@microquant/contracts/shared/dag";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import { toWireTypesNamedValue } from "@microquant/model/dashboards/utils/converters/wire-types-named-value-converter";
import { describe, expect, test, vi } from "vitest";

import {
  computeRequestOf,
  decidedNodeIds,
  functionIdsOf,
  otherNodeIds,
  refreshRoots,
  snapshotResults,
  unreachedBelow,
  widgetFixtures,
} from "./run-requests.ts";

const arc = (source: number, target: number) => ({
  source: { nodeId: source, slotKey: "" },
  target: { nodeId: target, slotKey: "x" },
});
// 1 feeds 2, which feeds 3 and 4. 5 feeds 4.
const DAG: DAGJson = {
  nodes: {
    1: { widget: {} },
    2: { function: { functionId: "f.two" } },
    3: { widget: {} },
    4: { function: { functionId: "f.four" } },
    5: { function: {} },
  },
  arcs: [arc(1, 2), arc(2, 3), arc(2, 4), arc(5, 4)],
};

describe("a run's request", () => {
  test("names the brick of each function node, or none", () => {
    expect(functionIdsOf(DAG)).toEqual({ 2: "f.two", 4: "f.four", 5: "" });
  });

  test("gives the values of the DAG's widgets as its fixtures", () => {
    const values: NamedVariable[] = [
      { name: "n", container: "scalar", type: "int", value: 3 },
    ];
    expect(widgetFixtures(DAG, { 1: values, 3: [], 9: values })).toEqual({
      1: { items: values.map(toWireTypesNamedValue) },
      3: { items: [] },
    });
  });

  test("names the other nodes of the DAG", () => {
    expect(otherNodeIds(DAG, [2, 4])).toEqual([1, 3, 5]);
  });

  test("refreshes the brick, or every brick in a whole refresh", () => {
    expect(refreshRoots(DAG, 4)).toEqual([4]);
    expect(refreshRoots(DAG)).toEqual([2, 4, 5]);
  });

  test("names the last computation only for a sub-DAG compute", () => {
    const base = { dag: DAG, outputFixtures: {} };
    expect(computeRequestOf({ ...base, knownComputationUuid: "c" })).toEqual(
      base,
    );
    expect(
      computeRequestOf({
        ...base,
        outputNodes: [3],
        subdagRoots: [2],
        knownComputationUuid: "c",
      }),
    ).toEqual({
      ...base,
      outputNodes: [3],
      subdagRoots: [2],
      knownComputationUuid: "c",
    });
    // a compute of nodes whose computation is gone runs no roots, and names it all the same
    expect(
      computeRequestOf({ ...base, subdagRoots: [], knownComputationUuid: "c" }),
    ).toEqual({ ...base, knownComputationUuid: "c" });
  });
});

describe("the nodes an answer decides", () => {
  test("those named, or else the roots and their descendants, or else every node", () => {
    expect(decidedNodeIds(DAG, [1, 2, 3, 4, 5], [2], [7])).toEqual([7]);
    expect(decidedNodeIds(DAG, [1, 2, 3, 4, 5], [2]).sort()).toEqual([2, 3, 4]);
    expect(decidedNodeIds(DAG, [1, 2, 3, 4, 5], [])).toEqual([1, 2, 3, 4, 5]);
    expect(decidedNodeIds(DAG, [1, 2])).toEqual([1, 2]);
  });

  test("a run that stopped leaves stale the nodes below its answers that it never reached", () => {
    expect(unreachedBelow(DAG, new Set([2, 3])).sort()).toEqual([4]);
    expect(unreachedBelow(DAG, new Set())).toEqual([]);
  });
});

describe("a snapshot's results", () => {
  const STRING_DAG: DAGJson = {
    nodes: {
      6: {
        function: {
          functionId: "f.six",
          inputs: [],
          outputs: [{ name: "", spec: { dataType: { scalar: "STRING" } } }],
        },
      },
    },
    arcs: [],
  };
  const readable = {
    id: 6,
    results: { items: [{ name: "", value: { scalar: { string: "ok" } } }] },
  };

  test("are those of the DAG's nodes", () => {
    const shown = snapshotResults(STRING_DAG, {
      results: [readable, { ...readable, id: 7 }],
    });
    expect(Object.keys(shown)).toEqual(["6"]);
    expect(shown[6]!.results.values).toEqual([
      { name: "", container: "scalar", type: "str", value: "ok" },
    ]);
  });

  test("are none when one of them can't be read", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      snapshotResults(STRING_DAG, {
        results: [
          { id: 6, results: { items: [{ name: "", value: { scalar: {} } }] } },
        ],
      }),
    ).toEqual({});
    vi.restoreAllMocks();
  });
});
