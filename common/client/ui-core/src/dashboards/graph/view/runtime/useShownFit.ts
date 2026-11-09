import { useEffect } from 'react';

import { INSPECT_PANEL_WIDTH } from '../../../components/run/InspectPanel.tsx';
import { selectLinked } from '../../linked-selection.ts';
import { endShownFit, requestShown } from '../../show-in-graph.ts';
import { boundsOf } from '../geometry.ts';
import type { RuntimeModel } from './useRuntimeModel.ts';
import type { RuntimeSources } from './useRuntimeSources.ts';

// The least room beside the run details that Show in graph fits the view in, else it fits the pane
const SHOWN_MIN_ROOM = 320;

/**
 * The error banner's Show in graph: the view fits the failed boxes and their direct
 * inputs, beside the run details where there's room, the first is selected, in the split its
 * panel too, and the failed ones pulse. The view fits again as the pane's size changes, until the
 * user moves it or the graph closes. With reduced motion the view moves at once.
 */
export function useShownFit({
  request,
  inspected,
  reducedMotion,
  linking,
  byId,
  paneSize,
  view,
  pane,
}: Pick<RuntimeSources, 'request' | 'inspected' | 'reducedMotion' | 'linking'> &
  Pick<RuntimeModel, 'byId' | 'paneSize' | 'view' | 'pane'>) {
  const sizes = [
    ...(request?.fit ?? []).map((id) => {
      const rect = byId.get(`${id}`)?.rect;
      return `${rect?.width}x${rect?.height}`;
    }),
    `${paneSize.width}x${paneSize.height}`,
  ].join(' ');
  useEffect(() => {
    if (!request || request.ended || !view.current) return;
    if (!paneSize.width || !paneSize.height || request.sizes === sizes) return;
    const fit = request.fit
      .map((id) => byId.get(`${id}`)?.rect)
      .filter((rect) => rect !== undefined);
    if (fit.length > 0) {
      // The run details' panel covers the pane's right, at the window's right
      const rect = pane.current?.getBoundingClientRect();
      const left =
        window.innerWidth - Math.min(INSPECT_PANEL_WIDTH, window.innerWidth);
      const covered =
        inspected !== null && rect
          ? Math.max(0, rect.right - Math.max(rect.left, left))
          : 0;
      const room = paneSize.width - covered;
      view.current.fitBounds(boundsOf(fit), {
        width: room >= SHOWN_MIN_ROOM ? room : paneSize.width,
        padding: 0.2,
        duration: reducedMotion || request.done ? 0 : 400,
      });
    }
    if (!request.done && linking) {
      selectLinked(request.selected, 'graph');
    }
    requestShown(request.count, sizes);
  }, [request, paneSize, sizes]);
  useEffect(() => () => endShownFit({ fitted: true }), []);
}
