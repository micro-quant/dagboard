// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from "react";
import { MantineProvider } from "@mantine/core";
import type { TableType } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import {
  createGrid,
  type ColDef,
  type GridApi,
  type GridReadyEvent,
  type StateUpdatedEvent,
} from "ag-grid-community";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChartThemeProvider } from "../../shared/chart-theme.ts";
import { ReportLayoutProvider } from "../../shared/report-layout.ts";
import { WidgetTitleIdProvider } from "../../shared/widget-title.ts";
import {
  SelectionResetsProvider,
  ViewStateKeyProvider,
  selectionKey,
} from "../../shared/view-state.ts";
import type { TableVizWidgetProps } from "./config.ts";
import AgGridWidget from "./widget.tsx";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The grid the widget draws, whose onStateUpdated the tests call as a selection would, and whose
// columns and rows they give a real grid to sort
const drawn = vi.hoisted(() => ({
  onStateUpdated: undefined as undefined | ((event: StateUpdatedEvent) => void),
  onGridReady: undefined as undefined | ((event: GridReadyEvent) => void),
  onModelUpdated: undefined as undefined | (() => void),
  onDisplayedColumnsChanged: undefined as undefined | (() => void),
  columnDefs: [] as ColDef[],
  rowData: [] as Record<string, unknown>[],
}));
vi.mock("ag-grid-react", () => ({
  AgGridReact: (props: {
    onStateUpdated: (event: StateUpdatedEvent) => void;
    onGridReady: (event: GridReadyEvent) => void;
    onModelUpdated: () => void;
    onDisplayedColumnsChanged: () => void;
    columnDefs: ColDef[];
    rowData: Record<string, unknown>[];
  }) => {
    drawn.onStateUpdated = props.onStateUpdated;
    drawn.onGridReady = props.onGridReady;
    drawn.onModelUpdated = props.onModelUpdated;
    drawn.onDisplayedColumnsChanged = props.onDisplayedColumnsChanged;
    drawn.columnDefs = props.columnDefs;
    drawn.rowData = props.rowData;
    // The element AG Grid gives the grid's role
    return <div role="grid" />;
  },
}));

// Twelve rows, so a selection spans rows on both sides of 10
const TABLE: TableType = [
  {
    name: "Row",
    type: "int",
    values: Array.from({ length: 12 }, (_, i) => i),
  },
];

let container: HTMLDivElement;
let root: Root;
// How the dagboard clears the widgets' selections, the widget's key being "7"
const resets = new Map<string, () => void>();

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  drawn.onStateUpdated = undefined;
  vi.restoreAllMocks();
});

function draw(
  table: TableType,
  settings: Partial<TableVizWidgetProps["settings"]> = {},
  onWidgetUpdate = vi.fn(),
  inReport = false,
  titleId?: string,
) {
  act(() =>
    root.render(
      <MantineProvider>
        <WidgetTitleIdProvider value={titleId}>
        <SelectionResetsProvider value={resets}>
          <ViewStateKeyProvider value="7">
            <ReportLayoutProvider value={inReport}>
              <ChartThemeProvider
                value={{ withColorAxis: {}, withoutColorAxis: {} }}
              >
                <AgGridWidget
                  label=""
                  disabled={false}
                  required={false}
                  settings={
                    {
                      "Column Formats": [["", ""]],
                      "Selection Mode": "single-row",
                      "Hide Columns": [],
                      "Heatmap Columns": [],
                      "Table-Wide Heatmap Scale": false,
                      CSS: "",
                      ...settings,
                    } as TableVizWidgetProps["settings"]
                  }
                  inputs={{ "": table }}
                  outputs={{ "Selected Values": [], "Selected Coordinates": [] }}
                  onWidgetUpdate={onWidgetUpdate}
                />
              </ChartThemeProvider>
            </ReportLayoutProvider>
          </ViewStateKeyProvider>
        </SelectionResetsProvider>
        </WidgetTitleIdProvider>
      </MantineProvider>,
    ),
  );
}

// Draws the widget, selects the grid's rows with these ids, and gives the rows of the Selected
// Values it then outputs
function select(selectionMode: string, rowIds: string[]): unknown[] {
  const onWidgetUpdate = vi.fn();
  draw(TABLE, { "Selection Mode": selectionMode }, onWidgetUpdate);
  act(() =>
    drawn.onStateUpdated!({
      sources: ["rowSelection"],
      state: { rowSelection: rowIds },
    } as unknown as StateUpdatedEvent),
  );
  const outputs = onWidgetUpdate.mock.lastCall![0] as {
    "Selected Values": TableType;
  };
  return outputs["Selected Values"][0]!.values;
}

describe("AgGridWidget", () => {
  it("outputs rows on both sides of 10 in row order", () => {
    expect(select("multiple-rows", ["3", "11"])).toEqual([3, 11]);
  });

  it("outputs rows 2 to 10 in row order, whatever order the grid gives", () => {
    expect(
      select("multiple-rows", ["10", "2", "3", "4", "5", "6", "7", "8", "9"]),
    ).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("outputs no rows once the grid's last selected row is deselected", () => {
    const onWidgetUpdate = vi.fn();
    draw(TABLE, { "Selection Mode": "single-row" }, onWidgetUpdate);
    // The grid gives no row selection at all then
    act(() =>
      drawn.onStateUpdated!({
        sources: ["rowSelection"],
        state: {},
      } as unknown as StateUpdatedEvent),
    );
    const outputs = onWidgetUpdate.mock.lastCall![0] as {
      "Selected Values": TableType;
      "Selected Coordinates": TableType;
    };
    expect(outputs["Selected Values"][0]!.values).toEqual([]);
    expect(outputs["Selected Coordinates"].map((col) => col.values)).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });

  it("lets the dagboard clear its selection, which the grid deselects", () => {
    draw(TABLE);
    const api = { deselectAll: vi.fn() };
    act(() => drawn.onGridReady!({ api } as unknown as GridReadyEvent));
    for (const output of ["Selected Values", "Selected Coordinates"]) {
      resets.get(selectionKey("7", output))!();
    }
    expect(api.deselectAll).toHaveBeenCalledTimes(2);
  });
});

// Gives the columns and rows the widget drew to a real grid, sorted on `field`
function sortedGrid(field: string, sort: "asc" | "desc" = "asc"): GridApi {
  const div = document.createElement("div");
  container.appendChild(div);
  const api = createGrid(div, {
    columnDefs: drawn.columnDefs,
    rowData: drawn.rowData,
    getRowId: (params) => params.data.__rowIdx,
  });
  api.applyColumnState({ state: [{ colId: field, sort }] });
  return api;
}

// Each row's cell in `field` as the grid shows it, in the order it shows them
function shown(api: GridApi, field: string): string[] {
  const cells: string[] = [];
  api.forEachNodeAfterFilterAndSort((node) => {
    const value = api.getCellValue({
      rowNode: node,
      colKey: field,
      useFormatter: true,
    });
    cells.push(String(value ?? ""));
  });
  return cells;
}

const SALES: TableType = [
  { name: "Sales", type: "float", values: [900, 1000, 25000, 5, null] },
  {
    name: "When",
    type: "date",
    values: [
      new Date("2024-01-05T00:00:00Z"),
      new Date("2024-02-01T00:00:00Z"),
      new Date("2024-03-10T00:00:00Z"),
      new Date("2024-12-01T00:00:00Z"),
      null,
    ],
  },
] as TableType;

describe("AgGridWidget with columns of the same name", () => {
  it("shows each column's own values, and keeps the row id apart from a column's", () => {
    // pd.concat of two frames that each have a close column gives two columns named close
    draw([
      { name: "close", type: "float", values: [1, 2] },
      { name: "close", type: "float", values: [30, 40] },
      { name: "__rowIdx", type: "str", values: ["a", "b"] },
      { name: "ret.1d", type: "float", values: [0.5, 0.25] },
    ] as TableType);
    const api = sortedGrid("close", "desc");
    expect(api.getAllDisplayedColumns().map((col) => col.getColId())).toEqual([
      "close",
      "close_1",
      "__rowIdx",
      "ret.1d",
    ]);
    expect(shown(api, "close")).toEqual(["2", "1"]);
    expect(shown(api, "close_1")).toEqual(["40", "30"]);
    expect(shown(api, "__rowIdx")).toEqual(["b", "a"]);
    expect(shown(api, "ret.1d")).toEqual(["0.25", "0.5"]);
    expect(api.getRowNode("1")?.data[1]).toBe(40);
    api.destroy();
  });
});

describe("AgGridWidget with no columns", () => {
  it("gives the grid no rows, which it shows as such rather than as loading", () => {
    draw([]);
    expect(drawn.rowData).toEqual([]);
  });
});

describe("AgGridWidget sorting", () => {
  it("sorts a formatted number column by number and shows it formatted", () => {
    draw(SALES, { "Column Formats": [["Sales", "0,0"]] });
    const api = sortedGrid("Sales");
    // A missing element sorts first and shows blank, not 0
    expect(shown(api, "Sales")).toEqual(["", "5", "900", "1,000", "25,000"]);
    api.destroy();
  });

  it("sorts a date column by time", () => {
    draw(SALES);
    const api = sortedGrid("When", "desc");
    expect(shown(api, "When")).toEqual([
      "Dec 01 2024, 00:00:00",
      "Mar 10 2024, 00:00:00",
      "Feb 01 2024, 00:00:00",
      "Jan 05 2024, 00:00:00",
      "",
    ]);
    api.destroy();
  });

  it("sorts a float column holding NaN and the infinities by number, NaN after the missing cells", () => {
    // A float column holds NaN and the infinities as the text protobuf JSON writes them
    const returns = [
      {
        name: "Return",
        type: "float",
        values: [3, "NaN", 1, 5, "NaN", 2, 4, "Infinity", "-Infinity", null],
      },
    ] as unknown as TableType;
    draw(returns);
    const up = sortedGrid("Return");
    expect(shown(up, "Return")).toEqual(
      ["", "NaN", "NaN", "-Infinity", "1", "2", "3", "4", "5", "Infinity"],
    );
    up.destroy();
    const down = sortedGrid("Return", "desc");
    expect(shown(down, "Return")).toEqual(
      ["Infinity", "5", "4", "3", "2", "1", "-Infinity", "NaN", "NaN", ""],
    );
    down.destroy();
  });

  it("sorts a text column alphabetically, whatever the case and accents, missing cells first", () => {
    const names = [
      {
        name: "Name",
        type: "str",
        values: ["Zoom", "apple", null, "eBay", "Émile", "Banana", "zebra"],
      },
    ] as unknown as TableType;
    draw(names);
    const up = sortedGrid("Name");
    expect(shown(up, "Name")).toEqual(
      ["", "apple", "Banana", "eBay", "Émile", "zebra", "Zoom"],
    );
    up.destroy();
    const down = sortedGrid("Name", "desc");
    expect(shown(down, "Name")).toEqual(
      ["Zoom", "zebra", "Émile", "eBay", "Banana", "apple", ""],
    );
    down.destroy();
  });

  it("keeps a heatmap cell's colour on its value after a sort", () => {
    draw(SALES, { "Heatmap Columns": ["Sales"] });
    const colour = (api: GridApi) => {
      const byValue: Record<string, unknown> = {};
      const colDef = drawn.columnDefs[0]!;
      api.forEachNodeAfterFilterAndSort((node) => {
        const style = (
          colDef.cellStyle as (params: unknown) => { backgroundColor?: string }
        )({ node, data: node.data, value: node.data[0] });
        byValue[String(node.data[0])] = style?.backgroundColor;
      });
      return byValue;
    };
    const unsorted = createGrid(document.createElement("div"), {
      columnDefs: drawn.columnDefs,
      rowData: drawn.rowData,
      getRowId: (params) => params.data.__rowIdx,
    });
    const before = colour(unsorted);
    unsorted.destroy();
    const sorted = sortedGrid("Sales", "desc");
    expect(colour(sorted)).toEqual(before);
    // The biggest and smallest values have different colours, so the check means something
    expect(before["25000"]).not.toEqual(before["5"]);
    sorted.destroy();
  });
});

// The printed table's cells, the header's first, and the background of each printed cell
function printed(): { cells: string[][]; backgrounds: string[][] } {
  const rows = [...container.querySelectorAll(".report-print-table tr")];
  return {
    cells: rows.map((row) =>
      [...row.querySelectorAll("th, td")].map((cell) => cell.textContent ?? ""),
    ),
    backgrounds: rows.map((row) =>
      [...row.querySelectorAll("td")].map((cell) =>
        (cell as HTMLElement).style.getPropertyValue(
          "--report-cell-background",
        ),
      ),
    ),
  };
}

describe("AgGridWidget in print", () => {
  it("prints the rows in the grid's sort and its columns in its order, with their colours", () => {
    draw(
      SALES,
      { "Column Formats": [["Sales", "0,0"]], "Heatmap Columns": ["Sales"] },
      vi.fn(),
      true,
    );
    // Before the grid is ready, the table prints in its own order
    expect(printed().cells.map((row) => row[0])).toEqual([
      "Sales",
      "900",
      "1,000",
      "25,000",
      "5",
      "",
    ]);
    const unsorted = printed().backgrounds;

    const api = sortedGrid("Sales", "desc");
    act(() => drawn.onGridReady!({ api } as GridReadyEvent));
    expect(printed().cells.map((row) => row[0])).toEqual([
      "Sales",
      "25,000",
      "1,000",
      "900",
      "5",
      "",
    ]);
    // Each value keeps its colour
    expect(printed().backgrounds[1]![0]).toBe(unsorted[3]![0]);

    act(() => {
      api.moveColumns(["When"], 0);
    });
    act(() => drawn.onDisplayedColumnsChanged!());
    const { cells, backgrounds } = printed();
    expect(cells[0]).toEqual(["When", "Sales"]);
    expect(cells[1]).toEqual(["Mar 10 2024, 00:00:00", "25,000"]);
    expect(cells).toHaveLength(6);
    expect(backgrounds[1]).toEqual(["", unsorted[3]![0]]);
    api.destroy();
  });

  it("leaves out the columns the widget hides", () => {
    draw(SALES, { "Hide Columns": ["When"] }, vi.fn(), true);
    const api = sortedGrid("Sales");
    act(() => drawn.onGridReady!({ api } as GridReadyEvent));
    expect(printed().cells[0]).toEqual(["Sales"]);
    expect(printed().cells[1]).toEqual([""]);
    api.destroy();
  });
});

describe("the grid's name", () => {
  const labelledBy = () =>
    container.querySelector('[role="grid"]')!.getAttribute("aria-labelledby");

  it("is its widget's title, and none when the widget has no title", () => {
    draw(TABLE, {}, vi.fn(), false, "title-7");
    expect(labelledBy()).toBe("title-7");
    draw(TABLE, {}, vi.fn(), false, undefined);
    expect(labelledBy()).toBeNull();
  });
});
