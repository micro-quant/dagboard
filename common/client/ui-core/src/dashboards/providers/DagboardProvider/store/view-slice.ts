import type { DagboardState } from '../utils/dagboard-state.ts';
import type { StoreAccess } from './slice-deps.ts';

/**
 * What the view shows of the dagboard: the tab in front, the run details in the side panel,
 * whether every tab shows at once, whether the side panel may delete wires, and whether the
 * viewer paused the automatic refreshes, and what the watch of a live dagboard is doing
 */
export type ViewSlice = Pick<
  DagboardState,
  | 'activeTabId'
  | 'inspected'
  | 'showsEveryTab'
  | 'wiresEditable'
  | 'autoRefreshPaused'
  | 'live'
  | 'liveValuesById'
  | 'setActiveTabId'
  | 'inspect'
  | 'setShowsEveryTab'
  | 'setWiresEditable'
  | 'setAutoRefreshPaused'
  | 'setLive'
>;

/** The view's state, which shows `shownTabId` first, and the actions that change it */
export function createViewSlice(
  { set }: Pick<StoreAccess, 'set'>,
  shownTabId: string
): ViewSlice {
  return {
    activeTabId: shownTabId,
    inspected: null,
    showsEveryTab: false,
    wiresEditable: false,
    autoRefreshPaused: false,
    live: null,
    liveValuesById: {},
    setActiveTabId: (tabId) => {
      set((state) => {
        state.activeTabId = tabId;
      });
    },
    inspect: (inspected) => {
      set((state) => {
        state.inspected = inspected;
      });
    },
    setShowsEveryTab: (showsEveryTab) => {
      set((state) => {
        state.showsEveryTab = showsEveryTab;
      });
    },
    setWiresEditable: (wiresEditable) => {
      set((state) => {
        state.wiresEditable = wiresEditable;
      });
    },
    setAutoRefreshPaused: (autoRefreshPaused) => {
      set((state) => {
        state.autoRefreshPaused = autoRefreshPaused;
      });
    },
    setLive: (live) => {
      set((state) => {
        // A copy, since the store's drafts take only mutable arrays
        state.live = live && { ...live, nodes: [...live.nodes] };
        // An ended watch's values go, so that its inputs show the viewer's again
        if (live === null) state.liveValuesById = {};
      });
    },
  };
}
