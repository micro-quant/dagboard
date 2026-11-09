import { useEffect } from 'react';

import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { useLinkedFrom } from '../linked-selection.ts';

/**
 * Opens the tab with the panel of the node selected in the graph, which then scrolls into view
 */
export function LinkedTab() {
  // ** global state ** //
  const selected = useLinkedFrom('graph');
  const tabIds = useDagboardContext((s) => s.dashboard.tabIds);
  const tabsById = useDagboardContext((s) => s.tabsById);
  const outputPanelsById = useDagboardContext((s) => s.outputPanelsById);
  const activeTabId = useDagboardContext((s) => s.activeTabId);
  const setActiveTabId = useDagboardContext((s) => s.setActiveTabId);

  // ** effects ** //
  const nodeId = selected?.nodeId;
  const count = selected?.count;
  useEffect(() => {
    if (nodeId === undefined) return;
    const tabId = tabIds.find((id) => {
      const tab = tabsById[id];
      return (
        tab?.inputWidgetIds.includes(nodeId) ||
        tab?.outputPanelIds.some((panelId) => {
          const panel = outputPanelsById[panelId];
          return (
            panel?.vizWidgetIds.includes(nodeId) ||
            panel?.inputWidgetIds.includes(nodeId)
          );
        })
      );
    });
    if (tabId !== undefined && tabId !== activeTabId) {
      setActiveTabId(tabId);
    }
    // Only as a node is selected, so the user can still change tabs
  }, [nodeId, count]);

  return null;
}
