import type {
  DashboardWrapper,
  ErrorOrNamedVariableWithValues,
  InputWidgetLocation,
} from "@microquant/model/dashboards/types/DashboardWrapper";
import type { Draft } from "immer";

/** A dagboard's layout and graph, with its nodes' values and results, as its store holds them. */
type PlacedState = DashboardWrapper & {
  valuesByNodeId: Record<number, ErrorOrNamedVariableWithValues>;
  resultsByNodeId: Record<number, ErrorOrNamedVariableWithValues>;
  nodeLoadingStates: Record<number, unknown>;
  nodeRunStates: Record<number, unknown>;
  nodeRunMs: Record<number, number>;
  nodeRunAt: Record<number, number>;
};

/** The list of Input Bricks at `location`: the dagboard's own, a tab's or a panel's. */
export const inputWidgetIdsAt = (
  state: Draft<DashboardWrapper>,
  location: InputWidgetLocation,
): number[] => {
  switch (location.level) {
    case "dashboard":
      return state.dashboard.inputWidgetIds;
    case "output-panel":
      return state.outputPanelsById[location.outputPanelId]!.inputWidgetIds;
    case "tab":
      return state.tabsById[location.tabId]!.inputWidgetIds;
  }
};

// Takes an Input Brick out of every list that places it: the dagboard's inputs, the tabs' and the
// panels'. Its location says where it should be, but the lists are what the dagboard shows and
// saves, so a location that went out of step with them leaves none of it behind.
export const takeInputWidgetOut = (
  state: Draft<DashboardWrapper>,
  widgetId: number,
) => {
  const withoutIt = (widgetIds: number[]) =>
    widgetIds.filter((id) => id != widgetId);
  state.dashboard.inputWidgetIds = withoutIt(state.dashboard.inputWidgetIds);
  Object.values(state.tabsById).forEach((tab) => {
    if (tab.inputWidgetIds.includes(widgetId)) {
      tab.inputWidgetIds = withoutIt(tab.inputWidgetIds);
    }
  });
  Object.values(state.outputPanelsById).forEach((panel) => {
    if (panel.inputWidgetIds.includes(widgetId)) {
      panel.inputWidgetIds = withoutIt(panel.inputWidgetIds);
    }
  });
};

// Takes a node out of the dagboard with all that is its: its values, results, run state, wires,
// aliases, sub-dagboard selector, and its place in the dagboard, a tab or a panel. A place that is
// gone already, as for an input a dagboard saved after its tab was deleted, has nothing to take.
// The next node added may get its id, so it starts with none of the removed node's run.
export const dropNode = (state: Draft<PlacedState>, nodeId: number) => {
  const removedNode = state.nodesById[nodeId];
  delete state.nodesById[nodeId];
  delete state.valuesByNodeId[nodeId];
  delete state.widgetValuesById[nodeId];
  delete state.nodeLoadingStates[nodeId];
  delete state.nodeRunStates[nodeId];
  delete state.nodeRunMs[nodeId];
  delete state.nodeRunAt[nodeId];

  const removedNodeOutputsTarget = state.resultsByNodeId[nodeId]?.values.some(
    (v) => v.name === "_target",
  );
  if (removedNodeOutputsTarget) {
    state.dashboard.settings.subdagboardSelector =
      state.dashboard.settings.subdagboardSelector.filter(
        (selector) => selector.id !== nodeId,
      );
  }
  delete state.resultsByNodeId[nodeId];

  state.edges = state.edges.filter(
    (edge) => edge.sourceNodeId != nodeId && edge.targetNodeId != nodeId,
  );

  // Its outputs' aliases go with it, so the next node, which may get its id, has none of
  // them, and another can take them. Discard puts them back, as it does the node.
  Object.entries(state.nodeAliases).forEach(([alias, slot]) => {
    if (slot.nodeId == nodeId) {
      delete state.nodeAliases[alias];
    }
  });

  if (removedNode?.type == "inpWidget") {
    takeInputWidgetOut(state, nodeId);
  } else if (removedNode?.type == "vizWidget") {
    Object.values(state.outputPanelsById).forEach((outputPanel) => {
      const widgetIdx = outputPanel.vizWidgetIds.findIndex(
        (widgetId) => widgetId == nodeId,
      );
      if (widgetIdx != -1) {
        outputPanel.vizWidgetIds.splice(widgetIdx, 1);
      }
    });
  }
};

/**
 * The bricks placed in the panels `panelIds` and, with `tabId`, at the end of that tab: their Viz
 * Bricks, and their Input Bricks, by where each says it is as well as by the lists.
 */
export const bricksPlacedIn = (
  state: Pick<DashboardWrapper, "nodesById" | "outputPanelsById" | "tabsById">,
  panelIds: string[],
  tabId?: string,
): number[] => {
  const ids = new Set<number>();
  for (const panelId of panelIds) {
    const panel = state.outputPanelsById[panelId];
    panel?.vizWidgetIds.forEach((id) => ids.add(id));
    panel?.inputWidgetIds.forEach((id) => ids.add(id));
  }
  if (tabId !== undefined) {
    state.tabsById[tabId]?.inputWidgetIds.forEach((id) => ids.add(id));
  }
  for (const [id, node] of Object.entries(state.nodesById)) {
    if (node.type != "inpWidget") continue;
    const location = node.location;
    if (
      (location.level == "output-panel" &&
        panelIds.includes(location.outputPanelId)) ||
      (location.level == "tab" && location.tabId === tabId)
    ) {
      ids.add(parseInt(id));
    }
  }
  return [...ids].filter((id) => state.nodesById[id] !== undefined);
};

/** A dagboard's tabs, in order, with their names. */
type TabsOf = {
  dashboard: Pick<DashboardWrapper["dashboard"], "tabIds">;
  tabsById: Record<string, { name: string }>;
};

/**
 * The tab of `next` that goes on showing `shownTabId`, the tab of `previous` shown, when the same
 * dagboard is read again, as after a save, or put back as it was saved, as Discard does: the tab
 * of the same name, the one at the same place first when several have it, as tabs get new ids each
 * time a dagboard is read; else the tab at the same place, as when the shown tab was renamed; else
 * the first tab.
 */
export function sameTab(
  previous: TabsOf,
  shownTabId: string | undefined,
  next: TabsOf,
): string {
  const nextIds = next.dashboard.tabIds;
  const place = shownTabId ? previous.dashboard.tabIds.indexOf(shownTabId) : -1;
  const name = shownTabId ? previous.tabsById[shownTabId]?.name : undefined;
  if (place === -1 || name === undefined) {
    return nextIds[0]!;
  }
  const atPlace = nextIds[place];
  if (atPlace !== undefined && next.tabsById[atPlace]?.name === name) {
    return atPlace;
  }
  return (
    nextIds.find((id) => next.tabsById[id]?.name === name) ??
    atPlace ??
    nextIds[0]!
  );
}

/**
 * The id a node added to the dagboard gets: one above every id its nodes use, and its kept nodes
 * and default values, which use node ids too.
 */
export function nextNodeId(
  wrapper: Pick<DashboardWrapper, "nodesById" | "kept">,
): number {
  const usedNodeIds = [
    ...Object.keys(wrapper.nodesById),
    ...Object.keys(wrapper.kept?.nodes || {}),
    ...Object.keys(wrapper.kept?.defaultValues || {}),
  ];
  return Math.max(0, ...usedNodeIds.map((n) => parseInt(n))) + 1;
}
