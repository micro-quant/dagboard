import type {
  DagboardJson,
  InputWidgetJson,
  OutputPanelJson,
  TabJson,
  VisualizationWidgetJson,
} from '@microquant/contracts/shared/dagboard';
import { v4 as uuid } from 'uuid';

import type { OutputPanel, Tab } from '../../../types/DashboardWrapper.ts';

// The panels of a loaded dagboard: its input panel, its tabs and their output panels, each tab and
// output panel under a new id. Each widget entry a panel lists is noted by its widget's id, so that
// the widget's node can be read with it.

/** The first entry that lists each widget, by widget id, for each kind of panel. */
export interface WidgetEntries {
  /** In the dagboard's own input panel. */
  dashboard: Record<number, InputWidgetJson>;
  /** In an output panel's input panel, with that output panel's id. */
  outputPanel: Record<number, { widget: InputWidgetJson; outputPanelId: string }>;
  /** In a tab's input panel, with that tab's id. */
  tab: Record<number, { widget: InputWidgetJson; tabId: string }>;
  /** Among an output panel's charts. */
  visualization: Record<number, VisualizationWidgetJson>;
}

/** A dagboard's panels as studio holds them, and the widget entries they list. */
interface Panels {
  /** The widgets of the dagboard's own input panel. */
  inputWidgetIds: number[];
  tabIds: string[];
  tabsById: Record<string, Tab>;
  outputPanelsById: Record<string, OutputPanel>;
  entries: WidgetEntries;
}

// An input or visualization widget entry that names its widget. An entry with none, as a
// model's save could write, is left out, so its node lives nowhere and the page still opens
const hasWidget = (entry: { widget?: object | null } | null | undefined): boolean =>
  entry?.widget != null;

/** Reads the tabs, then the dagboard's own input panel. */
export function fromPanels(pbDashboard: DagboardJson): Panels {
  const panels: Panels = {
    inputWidgetIds: [],
    tabIds: [],
    tabsById: {},
    outputPanelsById: {},
    entries: { dashboard: {}, outputPanel: {}, tab: {}, visualization: {} },
  };
  pbDashboard.tabs?.forEach((tab) => {
    fromTab(tab, panels);
  });
  (pbDashboard.inputPanel?.inputWidgets || []).filter(hasWidget).forEach((iw) => {
    panels.inputWidgetIds.push(iw.widget!.id!);
    panels.entries.dashboard[iw.widget!.id!] ??= iw;
  });
  return panels;
}

/** Adds a tab, after its output panels, and notes the entries of its input panel. */
function fromTab(tab: TabJson, panels: Panels): void {
  const outputPanelIds: string[] = [];
  tab.outputPanels?.forEach((outputPanel) => {
    outputPanelIds.push(fromOutputPanel(outputPanel, panels));
  });

  const tabId = uuid();

  panels.tabIds.push(tabId);
  const inputWidgetIds: number[] = [];
  tab.inputPanel?.inputWidgets?.filter(hasWidget).forEach((iw) => {
    panels.entries.tab[iw.widget!.id!] ??= { widget: iw, tabId };
    inputWidgetIds.push(iw.widget!.id!);
  });
  panels.tabsById[tabId] = {
    name: tab.name || '',
    description: tab.description,
    outputPanelIds,
    inputWidgetIds,
    mergeInputsWithParent: tab.inputPanel?.mergeInputsWithParent,
  };
}

/** Adds an output panel, notes the entries of its charts and its input panel, and returns its id. */
function fromOutputPanel(outputPanel: OutputPanelJson, panels: Panels): string {
  const vizWidgetIds: number[] = [];
  outputPanel.visualizationWidgets?.filter(hasWidget).forEach((vizWidget) => {
    const vizWidgetId = vizWidget.widget!.id!;
    vizWidgetIds.push(vizWidgetId);
    panels.entries.visualization[vizWidgetId] ??= vizWidget;
  });

  const outputPanelId = uuid();

  const inputWidgetIds: number[] = [];
  outputPanel.inputPanel?.inputWidgets?.filter(hasWidget).forEach((iw) => {
    inputWidgetIds.push(iw.widget!.id!);
    panels.entries.outputPanel[iw.widget!.id!] ??= { widget: iw, outputPanelId };
  });
  panels.outputPanelsById[outputPanelId] = {
    vizWidgetIds,
    inputWidgetIds,
    mergeInputsWithParent: outputPanel.inputPanel?.mergeInputsWithParent,
    title: outputPanel.title || '',
    description: outputPanel.description,
    collapsible: outputPanel.collapsible ?? false,
  };
  return outputPanelId;
}
