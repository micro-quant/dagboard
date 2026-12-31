import { t } from '@microquant/model/core/i18n/locale';
import { ActionIcon, Tooltip } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { refreshesByItself } from '../components/auto-refresh.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';

/**
 * Pauses and resumes the automatic refreshes, the dagboard's and its bricks', which change its
 * charts and tables by themselves every few seconds: shown in view mode, where they run, while the
 * dagboard has one, even when it hides Refresh, so that a viewer can always stop them. It pauses a
 * live dagboard's updates too, which change its widgets by themselves in the same way.
 */
export const PauseAutoRefreshButton = () => {
  const shown = usePauseAutoRefreshShown();
  const paused = useDagboardContext((s) => s.autoRefreshPaused);
  const setPaused = useDagboardContext((s) => s.setAutoRefreshPaused);
  if (!shown) {
    return null;
  }
  const label = paused
    ? t('Resume automatic refresh')
    : t('Pause automatic refresh');
  return (
    <Tooltip label={label} withinPortal position="bottom">
      <ActionIcon onClick={() => setPaused(!paused)} aria-label={label}>
        <CustomIcon
          icon={paused ? 'tabler:player-play' : 'tabler:player-pause'}
        />
      </ActionIcon>
    </Tooltip>
  );
};

/**
 * Whether the dagboard shows its pause button: in view mode, while it refreshes by itself or is
 * live
 */
export function usePauseAutoRefreshShown(): boolean {
  const isViewMode = useLayoutStore(
    (state) => state.dashboardEditMode === undefined
  );
  const refreshes = useDagboardContext(refreshesByItself);
  const live = useDagboardContext((s) => s.live != null);
  return isViewMode && (refreshes || live);
}
