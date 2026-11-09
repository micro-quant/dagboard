import { FN_SETTING_REFRESH_NAME } from '@microquant/model/core/utils/constants';
import { refreshMilliseconds } from '@microquant/model/dashboards/utils/refresh-interval';

import type { DagboardState } from '../providers/DagboardProvider/utils/dagboard-state.ts';

/** The refresh interval, in ms, of each Logic Brick that refreshes by itself, by its node id */
export function brickRefreshIntervals(
  nodesById: DagboardState['nodesById']
): Record<string, number> {
  return Object.entries(nodesById).reduce(
    (map: Record<string, number>, [nodeId, node]) => {
      if (node.type !== 'function') {
        return map;
      }
      let refreshMs = 0;
      for (const setting of node.settings) {
        const { name, container, type, value } = setting;
        if (
          container === 'scalar' &&
          type === 'int' &&
          name === FN_SETTING_REFRESH_NAME
        ) {
          // A longer interval than setInterval can wait, saved before, refreshes nonstop
          refreshMs = refreshMilliseconds(value);
          break;
        }
      }
      if (refreshMs > 0) {
        map[nodeId] = refreshMs;
      }
      return map;
    },
    {}
  );
}

/** Whether the dagboard refreshes by itself: at its own interval, or at a brick's */
export function refreshesByItself(
  state: Pick<DagboardState, 'dashboard' | 'nodesById'>
): boolean {
  return (
    refreshMilliseconds(state.dashboard.settings.automaticRefreshTimeout) > 0 ||
    Object.keys(brickRefreshIntervals(state.nodesById)).length > 0
  );
}
