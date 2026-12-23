import type { DashboardWrapper } from "@microquant/model/dashboards/types/DashboardWrapper";
import { visibleNodeIds } from "@microquant/model/dashboards/utils/visible-node-ids";

/** What decides the nodes a dagboard's view shows */
type ViewParts = Pick<
  DashboardWrapper,
  "dashboard" | "tabsById" | "outputPanelsById"
> & {
  activeTabId: string;
  /** Whether the view shows every tab at once, as a report does */
  showsEveryTab: boolean;
};

/** The nodes the view shows: the active tab's, or in a report every tab's */
export function viewNodeIds(view: ViewParts): number[] {
  const tabIds = view.showsEveryTab
    ? view.dashboard.tabIds
    : [view.activeTabId];
  return [...new Set(tabIds.flatMap((tabId) => visibleNodeIds(view, tabId)))];
}

/** Whether the nodes the view shows may have changed: the tab, the layout or a report changed */
export function viewChanged(view: ViewParts, before: ViewParts): boolean {
  return (
    view.activeTabId !== before.activeTabId ||
    view.showsEveryTab !== before.showsEveryTab ||
    view.dashboard !== before.dashboard ||
    view.tabsById !== before.tabsById ||
    view.outputPanelsById !== before.outputPanelsById
  );
}
