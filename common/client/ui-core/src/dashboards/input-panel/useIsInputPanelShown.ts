import { useIsLayoutMode } from '../edit-mode/useIsLayoutMode.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { usePauseAutoRefreshShown } from './PauseAutoRefreshButton.tsx';

/**
 * Whether the dagboard shows its input panel: in layout mode, or when it has inputs, Refresh, or
 * the pause of its automatic refreshes
 */
export function useIsInputPanelShown(): boolean {
  const inputWidgetIds = useDagboardContext((s) => s.dashboard.inputWidgetIds);
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const layoutMode = useIsLayoutMode();
  const hideRefreshButton = useDagboardContext(
    (s) => s.dashboard.settings.hideRefreshButton
  );
  const pauseShown = usePauseAutoRefreshShown();
  const isLayoutMode = isRootDagboard && layoutMode;
  return (
    isLayoutMode ||
    inputWidgetIds.length !== 0 ||
    !hideRefreshButton ||
    pauseShown
  );
}
