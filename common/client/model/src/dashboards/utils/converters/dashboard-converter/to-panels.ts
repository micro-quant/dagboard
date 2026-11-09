import type {
  InputWidgetJson,
  OutputPanelJson,
  TabJson,
  VisualizationWidgetJson,
} from '@microquant/contracts/shared/dagboard';

import type {
  DashboardWrapper,
  InputWidgetNode,
  VizWidgetNode,
} from '../../../types/DashboardWrapper.ts';
import type { WidgetRegistry } from '../../../widgets/WidgetRegistry.ts';
import { toInputWidget } from '../input-widget-converter.ts';
import { toVisualizationWidgetLayouts } from '../visualization-widget-layouts-converter.ts';
import { toWidget } from '../widget-converter.ts';

// The panels of a dagboard to save: its tabs, their output panels, and the input and visualization
// widget entries each panel lists, in the order studio shows them.

/** The parts of a dagboard that its panels are read from. */
type PanelParts = Pick<
  DashboardWrapper,
  'tabsById' | 'outputPanelsById' | 'nodesById'
>;

/** The entries of the input widgets with these ids, in the same order. */
export function toInputWidgets(
  ids: number[],
  nodesById: PanelParts['nodesById'],
  registry: WidgetRegistry
): InputWidgetJson[] {
  return ids.map((id) =>
    toInputWidget(id, nodesById[id]! as InputWidgetNode, registry)
  );
}

/** The tab with this id, with its output panels and its input panel. */
export function toTab(
  id: string,
  { tabsById, outputPanelsById, nodesById }: PanelParts,
  registry: WidgetRegistry
): TabJson {
  const {
    name,
    description,
    outputPanelIds,
    inputWidgetIds,
    mergeInputsWithParent,
  } = tabsById[id]!;
  const outputPanels: OutputPanelJson[] = outputPanelIds.map((id) =>
    toOutputPanel(id, outputPanelsById, nodesById, registry)
  );
  const inputWidgets = toInputWidgets(inputWidgetIds, nodesById, registry);

  return {
    name,
    description,
    outputPanels,
    inputPanel: { inputWidgets, mergeInputsWithParent },
  };
}

/** The output panel with this id, with its charts and its input panel. */
function toOutputPanel(
  id: string,
  outputPanelsById: PanelParts['outputPanelsById'],
  nodesById: PanelParts['nodesById'],
  registry: WidgetRegistry
): OutputPanelJson {
  const {
    vizWidgetIds,
    title,
    description,
    collapsible,
    inputWidgetIds,
    mergeInputsWithParent,
  } = outputPanelsById[id]!;
  const inputWidgets = toInputWidgets(inputWidgetIds, nodesById, registry);
  const visualizationWidgets: VisualizationWidgetJson[] = vizWidgetIds.map(
    (id) => toVisualizationWidget(id, nodesById[id]! as VizWidgetNode, registry)
  );

  return {
    visualizationWidgets,
    title,
    description,
    collapsible,
    inputPanel: { inputWidgets, mergeInputsWithParent },
  };
}

/**
 * A chart's entry. It keeps the input panel it was loaded with, which studio doesn't edit, and the
 * layouts of the layout modes studio doesn't know.
 */
function toVisualizationWidget(
  id: number,
  vizWidget: VizWidgetNode,
  registry: WidgetRegistry
): VisualizationWidgetJson {
  return {
    widget: toWidget(id, vizWidget, registry),
    inputPanel: vizWidget.loaded?.inputPanel,
    layoutByLayoutmode: toVisualizationWidgetLayouts(
      vizWidget.layouts,
      vizWidget.loaded?.layoutByLayoutmode
    ),
  };
}
