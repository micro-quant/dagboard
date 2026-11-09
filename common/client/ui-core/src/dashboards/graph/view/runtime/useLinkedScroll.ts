import { useEffect } from 'react';

import { panToShow, sameViewport } from '../geometry.ts';
import type { RuntimeModel } from './useRuntimeModel.ts';
import type { RuntimeSources } from './useRuntimeSources.ts';

// How far from the graph's edge a node scrolled into view is
const LINKED_MARGIN = 16;

/**
 * In the split, the node of the panel selected in the dagboard scrolls into view, and the viewport
 * moves no more than that takes, with the same zoom
 */
export function useLinkedScroll({
  linking,
  selectedInDagboard,
  byId,
  view,
  paneSize,
}: Pick<RuntimeSources, 'linking' | 'selectedInDagboard'> &
  Pick<RuntimeModel, 'byId' | 'view' | 'paneSize'>) {
  const linkedNodeId = linking ? selectedInDagboard?.nodeId : undefined;
  const linkedCount = selectedInDagboard?.count;
  useEffect(() => {
    const box = linkedNodeId === undefined ? undefined : byId.get(`${linkedNodeId}`);
    if (!box || !view.current || !paneSize.width || !paneSize.height) return;
    const viewport = view.current.getViewport();
    const next = panToShow(
      box.rect,
      viewport,
      paneSize.width,
      paneSize.height,
      LINKED_MARGIN
    );
    if (!sameViewport(next, viewport)) {
      view.current.setViewport(next, { duration: 200 });
    }
    // Only as a panel is selected, so the user can still move the graph
  }, [linkedNodeId, linkedCount]);
}
