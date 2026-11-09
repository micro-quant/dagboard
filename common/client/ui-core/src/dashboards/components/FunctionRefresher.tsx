import { memo, useEffect } from 'react';
import { isEqual } from 'lodash-es';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { brickRefreshIntervals } from './auto-refresh.ts';

function FunctionRefresher() {
  const refreshOnTick = useDagboardContext((s) => s.refreshOnTick);
  const isViewMode = useLayoutStore(
    (state) => state.dashboardEditMode === undefined
  );

  const functionNodeIdsToRefreshTime = useDagboardContext(
    (s) => brickRefreshIntervals(s.nodesById),
    (older, newer) => {
      return isEqual(older, newer);
    }
  );

  useEffect(() => {
    const intervalIds = (
      isViewMode ? Object.entries(functionNodeIdsToRefreshTime) : []
    ).map(([nodeId, refreshMs]) => {
      // Object.entries gives the ids as strings, and the dagboard compares node ids as numbers
      const id = parseInt(nodeId);
      return setInterval(() => {
        refreshOnTick(id);
      }, refreshMs);
    });

    return () => {
      intervalIds.forEach(clearInterval);
    };
  }, [functionNodeIdsToRefreshTime, refreshOnTick, isViewMode]);

  return null;
}

export default memo(FunctionRefresher);
