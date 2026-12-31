import { Group } from '@mantine/core';

import RunIndicator from '../components/run/RunIndicator.tsx';
import { useReadOnlyScreen } from '../edit-mode/read-only-screen.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { useIsToolbarRendered } from '../toolbar/useIsToolbarRendered.ts';
import { LiveMark } from './LiveMark.tsx';
import { PauseAutoRefreshButton } from './PauseAutoRefreshButton.tsx';
import { RefreshDagboardButton } from './RefreshDagboardButton.tsx';

/**
 * Where the inputs' card shows the run's progress and its Cancel: nowhere where the toolbar is on
 * the page, since the toolbar has them; on a line of their own, above the fields, on a phone's
 * screen; and beside Refresh elsewhere. A phone's card has no room for them beside Refresh: they
 * would leave the fields no width, and push Refresh out of the card.
 */
export function useInputsRunIndicator(): 'none' | 'own-line' | 'beside-refresh' {
  const isToolbarRendered = useIsToolbarRendered();
  const readOnlyScreen = useReadOnlyScreen();
  if (isToolbarRendered) {
    return 'none';
  }
  return readOnlyScreen ? 'own-line' : 'beside-refresh';
}

/**
 * The inputs' Refresh, the pause of the automatic refreshes and live updates, the Live mark of a
 * live dagboard, and the run's status where
 * useInputsRunIndicator puts it beside them. The dagboard's settings aren't here any more: they're
 * in the toolbar's ⋯, or the edit strip's gear without the toolbar.
 */
export const RunButtons = () => {
  const hideRefreshButton = useDagboardContext(
    (s) => s.dashboard.settings.hideRefreshButton
  );
  const runIndicator = useInputsRunIndicator();

  return (
    <Group wrap="nowrap" align="flex-start">
      {runIndicator === 'beside-refresh' && <RunIndicator />}
      {!hideRefreshButton && <RefreshDagboardButton />}
      <PauseAutoRefreshButton />
      <LiveMark />
    </Group>
  );
};
