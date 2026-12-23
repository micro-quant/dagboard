import type { ArcJson } from "@microquant/contracts/shared/dag";
import type {
  DagboardJson,
  OutputPanelJson,
  TabJson,
  VisualizationWidget_LayoutJson,
} from "@microquant/contracts/shared/dagboard";
import type { DashboardWrapper } from "@microquant/model/dashboards/types/DashboardWrapper";
import { toDashboard } from "@microquant/model/dashboards/utils/converters/dashboard-converter/dashboard-converter";
import type { WidgetRegistry } from "@microquant/model/dashboards/widgets/WidgetRegistry";
import { isEqual, isPlainObject } from "lodash-es";

import { SCREEN_SIZES, type Size } from "../../../gridstack/gridsize-util.ts";

/** The layout modes a panel's grid lays out, as the saved layouts number them */
const GRID_MODES: [number, Size][] = [
  [1, "xs"],
  [2, "sm"],
  [3, "md"],
  [4, "lg"],
  [5, "xl"],
  [6, "report"],
];

/** What Save would write of a dagboard that the user changes by editing it */
export type ChangeableForm = Pick<
  ReturnType<typeof toDashboard>,
  "dashboard" | "searchMetadata"
>;

/**
 * What Save would write of `wrapper`, less what the user doesn't change by editing it:
 * - the inputs' values, which are the dagboard's state as it runs, as its results are;
 * - the grid's own layout: each panel's widgets as gridstack lays them out, kept inside the
 *   columns and apart, so that a position gridstack moves back counts as the one it shows;
 * - the order of the arcs, which the editor removes and adds back;
 * - and what's undefined, null or empty, which Save writes as it would write it missing.
 */
export function changeableForm(
  wrapper: DashboardWrapper,
  registry: WidgetRegistry,
): ChangeableForm {
  const {
    dashboard: { defaultValues: _defaultValues, ...dashboard },
    searchMetadata,
  } = toDashboard(wrapper, registry);
  return withoutEmpty({
    dashboard: {
      ...dashboard,
      dag: dashboard.dag && {
        ...dashboard.dag,
        arcs: dashboard.dag.arcs && sortedArcs(dashboard.dag.arcs),
      },
      tabs: dashboard.tabs?.map(laidOutTab),
    } as DagboardJson,
    searchMetadata,
  }) as ChangeableForm;
}

/**
 * Where `current` differs from `saved` in what the user can change, as paths into the
 * dagboard Save would write, such as `dashboard.tabs.0.name`: none for a dagboard that's as it
 * was saved, however its grid laid it out and whatever its inputs hold.
 */
export function dagboardChanges(
  saved: DashboardWrapper,
  current: DashboardWrapper,
  registry: WidgetRegistry,
): string[] {
  return formChanges(
    changeableForm(saved, registry),
    changeableForm(current, registry),
  );
}

/** Where two changeable forms differ, as paths */
export function formChanges(
  saved: ChangeableForm,
  current: ChangeableForm,
): string[] {
  const changes: string[] = [];
  const walk = (a: unknown, b: unknown, path: string) => {
    if (isEqual(a, b)) {
      return;
    }
    const bothObjects = isPlainObject(a) && isPlainObject(b);
    const sameLengthArrays =
      Array.isArray(a) && Array.isArray(b) && a.length === b.length;
    if (!bothObjects && !sameLengthArrays) {
      changes.push(path);
      return;
    }
    const x = a as Record<string, unknown>;
    const y = b as Record<string, unknown>;
    new Set([...Object.keys(x), ...Object.keys(y)]).forEach((key) =>
      walk(x[key], y[key], path ? `${path}.${key}` : key),
    );
  };
  walk(saved, current, "");
  return changes;
}

function sortedArcs(arcs: ArcJson[]): ArcJson[] {
  const keyOf = ({ source, target }: ArcJson) =>
    `${source?.nodeId}:${source?.slotKey}>${target?.nodeId}:${target?.slotKey}`;
  return [...arcs].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
}

function laidOutTab(tab: TabJson): TabJson {
  return { ...tab, outputPanels: tab.outputPanels?.map(laidOutPanel) };
}

function laidOutPanel(panel: OutputPanelJson): OutputPanelJson {
  const widgets = (panel.visualizationWidgets || []).map((widget) => ({
    ...widget,
    layoutByLayoutmode: { ...widget.layoutByLayoutmode },
  }));
  GRID_MODES.forEach(([mode, size]) => {
    const placed = widgets.filter(
      (widget) => widget.layoutByLayoutmode[mode] != undefined,
    );
    laidOut(
      placed.map((widget) => widget.layoutByLayoutmode[mode]!),
      SCREEN_SIZES[size].col,
    ).forEach((layout, i) => {
      placed[i]!.layoutByLayoutmode[mode] = layout;
    });
  });
  return { ...panel, visualizationWidgets: widgets };
}

/**
 * The layouts as gridstack lays them out in a grid of `columns` that floats: each one
 * fitted inside the columns, then, from the top left, pushed below those it overlaps. The layouts
 * keep their order.
 */
export function laidOut(
  layouts: VisualizationWidget_LayoutJson[],
  columns: number,
): VisualizationWidget_LayoutJson[] {
  const boxes = layouts.map((layout, i) => {
    const w = Math.min(Math.max(layout.width || 1, 1), columns);
    const x = Math.min(Math.max(layout.column || 0, 0), columns - w);
    const y = Math.max(layout.row || 0, 0);
    return { i, x, y, w, h: Math.max(layout.height || 1, 1) };
  });
  type Box = (typeof boxes)[number];
  const overlaps = (a: Box, b: Box) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const order = [...boxes].sort(
    (a, b) => a.y * columns + a.x - (b.y * columns + b.x) || a.i - b.i,
  );
  const done: Box[] = [];
  order.forEach((box) => {
    let blocker = done.find((other) => overlaps(box, other));
    while (blocker) {
      box.y = blocker.y + blocker.h;
      blocker = done.find((other) => overlaps(box, other));
    }
    done.push(box);
  });
  return layouts.map(({ minimumWidth, minimumHeight }, i) => {
    const { x, y, w, h } = boxes[i]!;
    // A minimum of 0 is none, which the grid writes back as undefined
    return {
      column: x,
      row: y,
      width: w,
      height: h,
      ...(minimumWidth ? { minimumWidth } : {}),
      ...(minimumHeight ? { minimumHeight } : {}),
    };
  });
}

/** `value` without the undefined, null, empty array and empty object fields, at any depth */
function withoutEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutEmpty);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const kept: Record<string, unknown> = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, field]) => {
    const normalized = withoutEmpty(field);
    if (!isEmpty(normalized)) {
      kept[key] = normalized;
    }
  });
  return kept;
}

function isEmpty(value: unknown): boolean {
  return (
    value == undefined ||
    (Array.isArray(value) && value.length === 0) ||
    (isPlainObject(value) && Object.keys(value as object).length === 0)
  );
}
