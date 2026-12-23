import type { DAGJson } from "@microquant/contracts/shared/dag";
import { describe, expect, test } from "vitest";

import { RunProgress } from "./runProgress.ts";

const arc = (source: number, target: number) => ({
  source: { nodeId: source, slotKey: "" },
  target: { nodeId: target, slotKey: "x" },
});

// 1 and 2 feed 3, which feeds 4. 5 has no arcs.
const DAG: DAGJson = {
  nodes: {
    1: { widget: {} },
    2: { function: { functionId: "f.two" } },
    3: { function: { functionId: "f.three" } },
    4: { widget: {} },
    5: { function: { functionId: "f.five" } },
  },
  arcs: [arc(1, 3), arc(2, 3), arc(3, 4)],
};

describe("RunProgress", () => {
  test("a node runs once every parent has finished, and is queued until then", () => {
    const progress = new RunProgress(DAG);
    expect(progress.states()).toEqual({
      1: "running",
      2: "running",
      3: "queued",
      4: "queued",
      5: "running",
    });

    progress.finish(1, false);
    expect(progress.states()[3]).toBe("queued");
    progress.finish(2, true);
    expect(progress.states()).toMatchObject({
      1: "done",
      2: "failed",
      3: "running",
      4: "queued",
    });
  });

  test("a node that finishes marks the nodes it depends on done, as results come out of order", () => {
    const progress = new RunProgress(DAG);
    progress.finish(4, false);
    expect(progress.states()).toEqual({
      1: "done",
      2: "done",
      3: "done",
      4: "done",
      5: "running",
    });
  });

  test("a node that fails marks nothing done, since validation errors come first", () => {
    const progress = new RunProgress(DAG);
    progress.finish(3, true);
    // 4 runs, to get its parent's error
    expect(progress.states()).toMatchObject({
      1: "running",
      2: "running",
      3: "failed",
      4: "running",
    });
  });

  test("the nodes without results end as the run did", () => {
    const progress = new RunProgress(DAG);
    progress.finish(3, false);
    expect(progress.states("done")).toMatchObject({ 4: "done", 5: "done" });
    expect(progress.states("cancelled")).toMatchObject({
      3: "done",
      4: "cancelled",
      5: "cancelled",
    });
    expect(progress.states("failed")).toMatchObject({
      1: "done",
      4: "failed",
      5: "failed",
    });
  });

  test("ignores results for nodes the request lacks", () => {
    const progress = new RunProgress(DAG);
    progress.finish(9, true);
    expect(Object.keys(progress.states())).toEqual(["1", "2", "3", "4", "5"]);
  });
});
