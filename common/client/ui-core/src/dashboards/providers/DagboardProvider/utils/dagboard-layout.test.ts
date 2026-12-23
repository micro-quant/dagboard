import { describe, expect, it } from "vitest";

import { nextNodeId, sameTab } from "./dagboard-layout.ts";

// A dagboard's tabs, named in order, with ids that start with `prefix`, as each read gives new ones
const tabs = (prefix: string, ...names: string[]) => ({
  dashboard: { tabIds: names.map((_, i) => `${prefix}${i}`) },
  tabsById: Object.fromEntries(
    names.map((name, i) => [`${prefix}${i}`, { name }]),
  ),
});

describe("sameTab", () => {
  const before = tabs("a", "Prices", "Risk", "Notes");

  it("keeps the tab of the same name at the same place", () => {
    expect(sameTab(before, "a1", tabs("b", "Prices", "Risk", "Notes"))).toBe(
      "b1",
    );
  });

  it("follows the tab by its name when it moved", () => {
    expect(sameTab(before, "a2", tabs("b", "Notes", "Prices"))).toBe("b0");
  });

  it("keeps the place of a renamed tab", () => {
    expect(sameTab(before, "a1", tabs("b", "Prices", "Risks", "Notes"))).toBe(
      "b1",
    );
  });

  it("picks the tab at the same place among several of the same name", () => {
    const twice = tabs("a", "Q", "Q", "Q");
    expect(sameTab(twice, "a2", tabs("b", "Q", "Q", "Q"))).toBe("b2");
  });

  it("shows the first tab when the shown one is gone and nothing is at its place", () => {
    expect(sameTab(before, "a2", tabs("b", "Prices"))).toBe("b0");
    expect(sameTab(before, undefined, tabs("b", "Prices", "Risk"))).toBe("b0");
    expect(sameTab(before, "unknown", tabs("b", "Prices", "Risk"))).toBe("b0");
  });
});

describe("nextNodeId", () => {
  const node = { type: "function" } as never;

  it("is one above every id the nodes, the kept nodes and the default values use", () => {
    expect(nextNodeId({ nodesById: {} })).toBe(1);
    expect(nextNodeId({ nodesById: { 3: node, 7: node } })).toBe(8);
    expect(
      nextNodeId({
        nodesById: { 3: node },
        kept: {
          modals: [],
          nodes: { 9: {} },
          arcs: [],
          defaultValues: { 12: { items: [] } },
        },
      }),
    ).toBe(13);
  });
});
