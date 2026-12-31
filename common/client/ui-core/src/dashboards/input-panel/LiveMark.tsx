import { t } from '@microquant/model/core/i18n/locale';
import { Badge, Tooltip } from '@mantine/core';

import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';

/**
 * Says that the dagboard is live, while the view watches it: its widgets update by themselves as
 * its sources change. Paused or stopped, it says so, with the reason the watch gave when it gave
 * one.
 */
export const LiveMark = () => {
  const live = useDagboardContext((s) => s.live);
  if (live === null) {
    return null;
  }
  const [label, color] =
    live.state === 'live'
      ? [t('Live'), 'green']
      : live.state === 'paused'
        ? [t('Live, paused'), 'gray']
        : [t('Live, stopped'), 'red'];
  return (
    <Tooltip
      label={live.message || t('This dagboard updates by itself as its data changes.')}
      withinPortal
      multiline
      maw={300}
    >
      <Badge size="sm" variant="light" color={color} data-live-state={live.state}>
        {label}
      </Badge>
    </Tooltip>
  );
};
