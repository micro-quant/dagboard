import type { DagboardJson } from "@microquant/contracts/shared/dagboard";
import type {
  DashboardWrapper,
  FunctionNode,
  VizWidgetNode,
} from "@microquant/model/dashboards/types/DashboardWrapper";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import fromDashboard from "@microquant/model/dashboards/utils/converters/dashboard-converter/dashboard-converter";
import { getMockMMDagboardDagboard } from "@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/market-movers/getMockMMDagboardDagboard";
import { cloneDeep } from "lodash-es";
import { describe, expect, test } from "vitest";

import { defaultWidgetRegistry } from "../../../widgets/widgetRegistry.ts";
import { dagboardChanges, laidOut } from "./dagboardChanges.ts";

// Market Movers: inputs 1 and 18, the brick 19, and a panel of the charts 6, 8, 10, 12 and 14, each
// with its layouts saved, minimum sizes of 0 included
function load(): DashboardWrapper {
  return fromDashboard(
    "test",
    "mq",
    "mm",
    getMockMMDagboardDagboard() as unknown as DagboardJson,
    { singleValue: { description: "Movers", icon: "tabler:chart-line" } },
    defaultWidgetRegistry,
  );
}

function changesTo(edit: (current: DashboardWrapper) => void): string[] {
  const saved = load();
  const current = cloneDeep(saved);
  edit(current);
  return dagboardChanges(saved, current, defaultWidgetRegistry);
}

const chart = (wrapper: DashboardWrapper, id = 6) =>
  wrapper.nodesById[id] as VizWidgetNode;
const panelOf = (wrapper: DashboardWrapper) =>
  Object.values(wrapper.outputPanelsById)[0]!;

describe("dagboardChanges: no change", () => {
  test("the dagboard as it was saved, loaded again with new ids for its tabs and panels", () => {
    expect(dagboardChanges(load(), load(), defaultWidgetRegistry)).toEqual([]);
  });

  test("the grid writing its layout back as it shows it", () => {
    // gridstack writes every widget of the panel back, without the minimum sizes, once one is
    // dropped where it was
    expect(
      changesTo((current) => {
        panelOf(current).vizWidgetIds.forEach((id) => {
          const { layouts } = chart(current, id);
          chart(current, id).layouts = {
            ...layouts,
            lg: { ...layouts.lg, minH: undefined, minW: undefined },
          };
        });
      }),
    ).toEqual([]);
  });

  test("a position the grid moves back: a width wider than the columns", () => {
    expect(
      changesTo((current) => {
        const { layouts } = chart(current);
        // xs has one column
        chart(current).layouts = { ...layouts, xs: { ...layouts.xs, w: 1 } };
      }),
    ).toEqual([]);
  });

  test("two widgets overlapping, which the grid pushes apart as they were", () => {
    expect(
      changesTo((current) => {
        // the second chart starts below the first, which it overlaps once moved up a row
        const second = chart(current, 8);
        second.layouts = {
          ...second.layouts,
          lg: { ...second.layouts.lg, row: second.layouts.lg.row - 1 },
        };
      }),
    ).toEqual([]);
  });

  test("a field undefined where the saved dagboard has none", () => {
    const saved = load();
    const tab = Object.values(saved.tabsById)[0]!;
    delete tab.description;
    delete tab.mergeInputsWithParent;
    delete panelOf(saved).description;
    const current = cloneDeep(saved);
    Object.values(current.tabsById)[0]!.description = undefined;
    Object.values(current.tabsById)[0]!.mergeInputsWithParent = undefined;
    panelOf(current).description = undefined;
    expect(dagboardChanges(saved, current, defaultWidgetRegistry)).toEqual([]);
  });

  test("the maps in another order, and the arcs too", () => {
    expect(
      changesTo((current) => {
        current.nodesById = Object.fromEntries(
          Object.entries(current.nodesById).reverse(),
        );
        current.edges = [...current.edges].reverse();
      }),
    ).toEqual([]);
  });

  test("the inputs' values and the results", () => {
    expect(
      changesTo((current) => {
        current.widgetValuesById[1] = [
          { name: "", type: "str", container: "array", value: ["AAPL"] },
        ];
        Object.assign(current, {
          valuesByNodeId: { 19: { values: [] } },
          resultsByNodeId: { 6: { values: [] } },
          nodeRunStates: { 19: "done" },
        });
      }),
    ).toEqual([]);
  });

  test("a change undone", () => {
    expect(
      changesTo((current) => {
        const { layouts } = chart(current);
        chart(current).layouts = {
          ...layouts,
          lg: { ...layouts.lg, col: 4 },
        };
        chart(current).layouts = layouts;
        const edge = current.edges[0]!;
        current.edges = current.edges.slice(1);
        current.edges = [...current.edges, edge];
      }),
    ).toEqual([]);
  });
});

describe("dagboardChanges: a change", () => {
  test("a widget added", () => {
    const changes = changesTo((current) => {
      current.nodesById[99] = { ...cloneDeep(chart(current)), label: "New" };
      panelOf(current).vizWidgetIds.push(99);
    });
    expect(changes).toContain("dashboard.dag.nodes.99");
    expect(changes).toContain(
      "dashboard.tabs.0.outputPanels.0.visualizationWidgets",
    );
  });

  test("a widget moved", () => {
    // in lg, the second chart moves a column right, still above the third
    expect(
      changesTo((current) => {
        const { layouts } = chart(current, 8);
        chart(current, 8).layouts = {
          ...layouts,
          lg: { ...layouts.lg, col: layouts.lg.col + 1 },
        };
      }),
    ).toEqual([
      "dashboard.tabs.0.outputPanels.0.visualizationWidgets.1.layoutByLayoutmode.4.column",
    ]);
  });

  test("a widget moved down, which leaves a gap above it that the grid keeps", () => {
    // in lg, the first chart is at the top
    expect(
      changesTo((current) => {
        const { layouts } = chart(current);
        chart(current).layouts = {
          ...layouts,
          lg: { ...layouts.lg, row: layouts.lg.row + 3 },
        };
      }),
    ).toContain(
      "dashboard.tabs.0.outputPanels.0.visualizationWidgets.0.layoutByLayoutmode.4.row",
    );
  });

  test("a widget made smaller, which leaves the one below it where it was", () => {
    // in lg, the first chart is half as high, and the fourth, below it, stays
    expect(
      changesTo((current) => {
        const { layouts } = chart(current);
        chart(current).layouts = {
          ...layouts,
          lg: { ...layouts.lg, h: layouts.lg.h / 2 },
        };
      }),
    ).toEqual([
      "dashboard.tabs.0.outputPanels.0.visualizationWidgets.0.layoutByLayoutmode.4.height",
    ]);
  });

  test("a widget resized", () => {
    expect(
      changesTo((current) => {
        const { layouts } = chart(current);
        chart(current).layouts = {
          ...layouts,
          xl: { ...layouts.xl, h: layouts.xl.h + 2 },
        };
      }),
    ).toEqual([
      "dashboard.tabs.0.outputPanels.0.visualizationWidgets.0.layoutByLayoutmode.5.height",
    ]);
  });

  test("a widget's setting edited", () => {
    const changes = changesTo((current) => {
      const { settings } = chart(current);
      const setting = settings.find((s) => s.type === "bool")!;
      chart(current).settings = settings.map((s) =>
        s === setting ? ({ ...s, value: !s.value } as NamedVariable) : s,
      );
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatch(
      /^dashboard\.tabs\.0\.outputPanels\.0\.visualizationWidgets\.0\.widget\.jsonSettings/,
    );
  });

  test("a brick's setting edited", () => {
    const changes = changesTo((current) => {
      const brick = current.nodesById[19] as FunctionNode;
      brick.settings = brick.settings.map((s) =>
        s.name === "timeoutMilliseconds"
          ? ({ ...s, value: 5000 } as NamedVariable)
          : s,
      );
    });
    expect(changes).toEqual([
      "dashboard.dag.nodes.19.function.timeoutMilliseconds",
    ]);
  });

  test("an edge wired, and one removed", () => {
    const edge = load().edges[0]!;
    expect(
      changesTo((current) => {
        current.edges.push({ ...edge, targetVariableName: "extra" });
      }),
    ).toEqual(["dashboard.dag.arcs"]);
    expect(
      changesTo((current) => {
        current.edges = current.edges.slice(1);
      }),
    ).toEqual(["dashboard.dag.arcs"]);
  });

  test("a widget removed", () => {
    const changes = changesTo((current) => {
      delete current.nodesById[14];
      panelOf(current).vizWidgetIds = panelOf(current).vizWidgetIds.filter(
        (id) => id !== 14,
      );
      current.edges = current.edges.filter((e) => e.targetNodeId !== 14);
    });
    expect(changes).toContain("dashboard.dag.nodes.14");
  });

  test("a tab renamed, and the dagboard's description", () => {
    expect(
      changesTo((current) => {
        Object.values(current.tabsById)[0]!.name = "Movers";
        current.dashboard.description = "Today";
      }),
    ).toEqual([
      "dashboard.tabs.0.name",
      "searchMetadata.singleValue.description",
    ]);
  });
});

describe("laidOut", () => {
  const at = (column: number, row: number, width = 1, height = 1) => ({
    column,
    row,
    width,
    height,
  });

  test("keeps each layout where it is, gaps above it included", () => {
    expect(laidOut([at(0, 4), at(1, 9), at(0, 6, 2)], 4)).toEqual([
      at(0, 4),
      at(1, 9),
      at(0, 6, 2),
    ]);
  });

  test("pushes a layout below the one it overlaps", () => {
    expect(laidOut([at(0, 0, 2, 2), at(1, 1, 2)], 4)).toEqual([
      at(0, 0, 2, 2),
      at(1, 2, 2),
    ]);
  });

  test("fits a layout inside the columns", () => {
    expect(laidOut([at(3, 0, 6)], 4)).toEqual([at(0, 0, 4)]);
    expect(laidOut([at(3, 0, 2)], 4)).toEqual([at(2, 0, 2)]);
  });

  test("keeps the minimum sizes that are set, and drops the ones of 0", () => {
    expect(
      laidOut(
        [
          { ...at(0, 0), minimumWidth: 2, minimumHeight: 0 },
          { ...at(1, 0), minimumWidth: undefined },
        ],
        4,
      ),
    ).toEqual([{ ...at(0, 0), minimumWidth: 2 }, at(1, 0)]);
  });
});
