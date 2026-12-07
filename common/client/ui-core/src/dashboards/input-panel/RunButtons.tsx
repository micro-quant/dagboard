import { Group } from '@mantine/core';

import RunIndicator from '../components/run/RunIndicator.tsx';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { useIsToolbarRendered } from '../toolbar/useIsToolbarRendered.ts';
import { PauseAutoRefreshButton } from './PauseAutoRefreshButton.tsx';
import { RefreshDagboardButton } from './RefreshDagboardButton.tsx';

/**
 * The inputs' run status, Refresh, and the pause of the automatic refreshes. The dagboard's
 * settings aren't here any more: they're in the toolbar's ⋯, or the edit strip's gear without
 * the toolbar.
 */
export const RunButtons = () => {
  const hideRefreshButton = useDagboardContext(
    (s) => s.dashboard.settings.hideRefreshButton
  );
  // The toolbar has the run status instead, where it's on the page
  const isToolbarRendered = useIsToolbarRendered();

  return (
    <Group wrap="nowrap" align="flex-start">
      {!isToolbarRendered && <RunIndicator />}
      {!hideRefreshButton && <RefreshDagboardButton />}
      <PauseAutoRefreshButton />
    </Group>
  );
};
