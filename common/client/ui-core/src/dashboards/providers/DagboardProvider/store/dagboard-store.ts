import type { DagCompute } from '@microquant/api-core';
import type { DashboardWrapper } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { WidgetRegistry } from '@microquant/model/dashboards/widgets/WidgetRegistry';
import type { UseNavigateResult } from '@tanstack/react-router';
import { createStore } from 'zustand';
import { immer } from 'zustand/middleware/immer';

import type { DagboardResults } from '../utils/dagboard-results.ts';
import type { DagboardState } from '../utils/dagboard-state.ts';
import { createRunEngine } from '../utils/run-engine.ts';
import { createEditsSlice, type SaveDagboard } from './edits-slice.ts';
import { createLayoutSlice } from './layout-slice.ts';
import { createNodesSlice } from './nodes-slice.ts';
import { createRunsSlice } from './runs-slice.ts';
import { createViewSlice } from './view-slice.ts';

export type DagboardStore = ReturnType<typeof createDagboardStore>;

/**
 * A dagboard's store: the dagboard as edited, with its nodes' values, results and runs, and the
 * actions that change them. Its run engine computes the dagboard, and the actions here edit it.
 * Each concern's state and actions are a slice of their own: the view, the edits and their save,
 * the layout, the nodes and the runs.
 */
export const createDagboardStore = (
  wrappedDagboard: DashboardWrapper,
  widgets: WidgetRegistry,
  saveDashboard: SaveDagboard,
  isRootDagboard: boolean,
  isSubdagboard: boolean,
  hiddenNodeIds: number[],
  navigate: UseNavigateResult<'/dashboards/$dashboardOrgAndBucket/$dashboardId'>,
  dagCompute: DagCompute,
  results?: DagboardResults,
  locked = false,
  storedVersion?: string,
  shownTabId: string = wrappedDagboard.dashboard.tabIds[0]!,
  /** Called when a run ends that computed the dagboard again after the user edited it */
  onRunAfterEdit?: () => void
) => {
  return createStore<DagboardState>()(
    immer<DagboardState>((set, get, store) => {
      const engine = createRunEngine({
        get,
        set,
        store,
        dagCompute,
        results,
        locked,
        onRunAfterEdit,
      });

      return {
        ...wrappedDagboard,
        isRootDagboard,
        isSubdagboard,
        hiddenNodeIds,
        locked,
        ...createViewSlice({ set }, shownTabId),
        ...createEditsSlice({
          get,
          set,
          engine,
          wrappedDagboard,
          widgets,
          saveDashboard,
          locked,
          storedVersion,
        }),
        ...createLayoutSlice({ get, set, engine }),
        ...createNodesSlice({ get, set, engine }),
        ...createRunsSlice({ engine, navigate }),
      };
    })
  );
};
