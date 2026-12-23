import type { DAGJson } from "@microquant/contracts/shared/dag";
import { describe, expect, test } from "vitest";

import {
  computingDag,
  outputNodesOf,
  withAncestors,
  withDescendants,
} from "./dag-parts.ts";

describe("outputNodesOf", () => {
  test("the visible nodes the compute runs", () => {
    expect(outputNodesOf([1, 2, 5], [2, 3, 5, 7])).toEqual([2, 5]);
  });

  test("the fallback when the compute runs no visible node", () => {
    expect(outputNodesOf([1], [3, 7], 3)).toEqual([3]);
    expect(outputNodesOf([1], [3, 7], 9)).toBeUndefined();
    expect(outputNodesOf([1], [3, 7])).toBeUndefined();
  });
});

const arc = (source: number, target: number) => ({
  source: { nodeId: source, slotKey: "" },
  target: { nodeId: target, slotKey: "x" },
});
// 1 feeds 2, which feeds 3 and 4. 5 feeds 4. 6 has no arcs.
const DAG: DAGJson = {
  nodes: {
    1: { widget: {} },
    2: { function: { functionId: "f.two" } },
    3: { widget: {} },
    4: { function: { functionId: "f.four" } },
    5: { function: { functionId: "f.five" } },
    6: { widget: {} },
  },
  arcs: [arc(1, 2), arc(2, 3), arc(2, 4), arc(5, 4)],
};

describe("the nodes linked to others", () => {
  test("ancestors and descendants", () => {
    expect([...withAncestors(DAG, [4])].sort()).toEqual([1, 2, 4, 5]);
    expect([...withDescendants(DAG, [2])].sort()).toEqual([2, 3, 4]);
    expect([...withDescendants(DAG, [6])]).toEqual([6]);
  });

  test("the part of the DAG that computes nodes", () => {
    expect(computingDag(DAG, [3])).toEqual({
      nodes: { 1: { widget: {} }, 2: DAG.nodes![2], 3: { widget: {} } },
      arcs: [arc(1, 2), arc(2, 3)],
    });
  });
});
