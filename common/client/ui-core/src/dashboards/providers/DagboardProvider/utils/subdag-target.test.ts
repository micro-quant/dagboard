import type { DashboardSettings } from "@microquant/model/dashboards/types/DashboardWrapper";
import { describe, expect, test } from "vitest";

import { selectedSubdagIndex, targetOf } from "./subdag-target.ts";

const target = (value: string) => ({
  name: "_target",
  container: "scalar" as const,
  type: "str" as const,
  value,
});
const other = {
  name: "n",
  container: "scalar" as const,
  type: "int" as const,
  value: 1,
};

describe("the sub-dagboard a brick picks", () => {
  test("is named by its `_target` output's value", () => {
    expect(targetOf([other, target("details")])).toBe("details");
    expect(targetOf([other])).toBeUndefined();
    expect(targetOf(undefined)).toBeUndefined();
  });

  test("opens the selector whose brick's target in the run is the same", () => {
    const selectors = [
      { id: 3 },
      { id: 5 },
    ] as DashboardSettings["subdagboardSelector"];
    const runResults = {
      3: { values: [target("summary")] },
      5: { values: [other, target("details")] },
    };
    expect(selectedSubdagIndex(selectors, runResults, "details")).toBe(1);
    expect(selectedSubdagIndex(selectors, runResults, "other")).toBe(-1);
  });
});
