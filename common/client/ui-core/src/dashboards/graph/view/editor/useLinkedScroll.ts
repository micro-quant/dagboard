import { useEffect } from 'react';

import { panToShow, sameViewport } from '../geometry.ts';
import type { EditorModel } from './useEditorModel.ts';
import type { EditorSources } from './useEditorSources.ts';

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
  measures,
  view,
  paneSize,
}: Pick<EditorSources, 'linking' | 'selectedInDagboard'> &
  Pick<EditorModel, 'byId' | 'measures' | 'view' | 'paneSize'>) {
  const linkedNodeId = linking ? selectedInDagboard?.nodeId : undefined;
  const linkedCount = selectedInDagboard?.count;
  useEffect(() => {
    const box =
      linkedNodeId === undefined ? undefined : byId.get(`${linkedNodeId}`);
    if (!box || !measures.has(box.id) || !view.current) return;
    if (!paneSize.width || !paneSize.height) return;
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
