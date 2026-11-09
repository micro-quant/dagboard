import type { XYPosition } from '../graph/graph-model.ts';

/**
 * Where a new widget goes: in an output panel, a chart among its widgets and an
 * input with its inputs; at the end of a tab, a chart in a new panel there and an input with the
 * tab's inputs; on the graph, the new node at that point, in the graph's own coordinates. Without
 * one, a chart goes in the active tab's first panel and an input with the dagboard's inputs.
 */
export type WidgetPlacement =
  | { outputPanelId: string }
  | { tabId: string }
  | { graph: XYPosition };

// Where the nodes just added go on the graph, by dagboard and node, until the graph lays them out:
// the node only exists once its editor applies, and the graph keeps its own layout. A node added on
// the graph has the point it was added at, and one added elsewhere null, for the automatic layout's
// place. Either way, the graph gives a new node no place it kept under its id, which a removed node
// may have left.
const positionsOnGraph = new Map<string, XYPosition | null>();

/**
 * Puts a node just added where it was added on the graph, `position`, or, with null, where the
 * automatic layout puts it, once the graph lays it out.
 */
export function placeOnGraph(
  dashboardId: string,
  nodeId: number,
  position: XYPosition | null
) {
  positionsOnGraph.set(`${dashboardId}/${nodeId}`, position);
}

/**
 * Where a node just added goes on the graph: the point it was added at, null for the automatic
 * layout's place, or undefined for a node that wasn't just added.
 */
export function placedOnGraph(
  dashboardId: string,
  nodeId: number
): XYPosition | null | undefined {
  return positionsOnGraph.get(`${dashboardId}/${nodeId}`);
}

/** Forgets where a node just added went, once the graph keeps it. */
export function forgetPlacedOnGraph(dashboardId: string, nodeId: number) {
  positionsOnGraph.delete(`${dashboardId}/${nodeId}`);
}

// The middle of each dagboard's graph editor in view, in the graph's own coordinates, while it's
// mounted: the page's + is outside it in the split
const graphMiddles = new Map<string, () => XYPosition>();

/** Keeps where the middle of the graph editor in view is, until the returned cleanup runs. */
export function keepGraphMiddle(
  dashboardId: string,
  middle: () => XYPosition
): () => void {
  graphMiddles.set(dashboardId, middle);
  return () => {
    if (graphMiddles.get(dashboardId) === middle) {
      graphMiddles.delete(dashboardId);
    }
  };
}

/** The middle of the dagboard's graph editor in view, where a node goes while it shows. */
export function inGraphMiddle(dashboardId: string): WidgetPlacement | undefined {
  const middle = graphMiddles.get(dashboardId);
  return middle && { graph: middle() };
}

// The output panel last clicked or focused in each dagboard while Edit is on, where the +'s Viz
// Brick goes
const selectedPanels = new Map<string, string>();

/** Keeps the output panel clicked or focused while Edit is on, or forgets it with none. */
export function selectPanel(dashboardId: string, outputPanelId?: string) {
  if (outputPanelId === undefined) {
    selectedPanels.delete(dashboardId);
  } else {
    selectedPanels.set(dashboardId, outputPanelId);
  }
}

/**
 * The selected panel, where the +'s Viz Brick goes, if it's one of `outputPanelIds`, the active
 * tab's: else the chart goes in the tab's first panel.
 */
export function inSelectedPanel(
  dashboardId: string,
  outputPanelIds: readonly string[]
): WidgetPlacement | undefined {
  const outputPanelId = selectedPanels.get(dashboardId);
  return outputPanelId !== undefined && outputPanelIds.includes(outputPanelId)
    ? { outputPanelId }
    : undefined;
}
