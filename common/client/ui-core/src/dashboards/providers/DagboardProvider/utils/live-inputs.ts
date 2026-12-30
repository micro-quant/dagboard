import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { DagboardState } from './dagboard-state.ts';

/**
 * The values an input shows while the dagboard is live: the latest its sources pushed, when they
 * feed it, or undefined for the viewer's own. Once the watch is paused or stopped, the viewer's
 * show again, and they may change them.
 */
export function liveInputValues(
  state: Pick<DagboardState, 'live' | 'liveValuesById'>,
  nodeId: number
): NamedVariable[] | undefined {
  if (state.live?.state !== 'live' || !state.live.nodes.includes(nodeId)) {
    return undefined;
  }
  return state.liveValuesById[nodeId];
}
