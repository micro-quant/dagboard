import { useEffect } from 'react';

import { INSPECT_PANEL_WIDTH } from '../../../components/run/InspectPanel.tsx';
import { selectLinked } from '../../linked-selection.ts';
import { endShownFit, requestShown } from '../../show-in-graph.ts';
import { boundsOf } from '../geometry.ts';
import { shownFitWidth, shownSizes } from './shown-fit.ts';
import type { EditorModel } from './useEditorModel.ts';
import type { EditorSources } from './useEditorSources.ts';

/**
 * The error banner's Show in graph: once the boxes are measured, the view fits the failed ones and
 * their direct inputs, beside the run details where there's room, the first is selected, in the
 * split its panel too, and the failed ones pulse. The view fits again as their sizes or the pane's
 * change, until the user moves it or the graph closes. With reduced motion the view moves at once.
 */
export function useShownFit({
  request,
  inspected,
  reducedMotion,
  linking,
  byId,
  paneSize,
  ready,
  view,
  pane,
}: Pick<EditorSources, 'request' | 'inspected' | 'reducedMotion' | 'linking'> &
  Pick<EditorModel, 'byId' | 'paneSize' | 'ready' | 'view' | 'pane'>) {
  const sizes = shownSizes(request?.fit, byId, paneSize);
  useEffect(() => {
    if (!request || request.ended || !view.current || !ready) return;
    if (!paneSize.width || !paneSize.height || request.sizes === sizes) return;
    const fit = request.fit
      .map((id) => byId.get(`${id}`)?.rect)
      .filter((rect) => rect !== undefined);
    if (fit.length > 0) {
      // The run details' panel covers the pane's right, at the window's right
      const rect = pane.current?.getBoundingClientRect();
      view.current.fitBounds(boundsOf(fit), {
        width: shownFitWidth(
          paneSize.width,
          rect,
          inspected !== null,
          window.innerWidth,
          INSPECT_PANEL_WIDTH
        ),
        padding: 0.2,
        duration: reducedMotion || request.done ? 0 : 400,
      });
    }
    if (!request.done && linking) {
      selectLinked(request.selected, 'graph');
    }
    requestShown(request.count, sizes);
  }, [request, ready, paneSize, sizes]);
  useEffect(() => () => endShownFit({ fitted: true }), []);
}
