import { clearLinked, selectLinked } from '../../linked-selection.ts';
import { clearShownSelection, endShownFit } from '../../show-in-graph.ts';
import type { ViewWire } from '../GraphView.tsx';
import type { RuntimeModel } from './useRuntimeModel.ts';
import type { RuntimeSources } from './useRuntimeSources.ts';

/**
 * The read-only graph's handlers: a box or a wire shows its run details, and in the split a box
 * selects its panel too. A click ends Show in graph's selection, and a move of the user's, not the
 * view's own, ends its fitting.
 */
export function useRuntimeHandlers({
  inspect,
  linking,
  edges,
}: Pick<RuntimeSources, 'inspect' | 'linking'> & Pick<RuntimeModel, 'edges'>) {
  return {
    onBoxClick: (id: string) => {
      const nodeId = parseInt(id);
      clearShownSelection();
      inspect({ nodeId });
      if (linking) {
        selectLinked(nodeId, 'graph');
      }
    },
    onWireClick: (wire: ViewWire) => {
      const edge = edges.find(({ id }) => id === wire.id);
      inspect({
        sourceNodeId: parseInt(wire.source),
        targetNodeId: parseInt(wire.target),
        ...(edge?.sourceHandle != null &&
          edge.targetHandle != null && {
            edge: {
              sourceVariableName: edge.sourceHandle,
              targetVariableName: edge.targetHandle,
            },
          }),
      });
    },
    onPaneClick: () => {
      clearShownSelection();
      if (linking) {
        clearLinked();
      }
    },
    onMoveStart: () => endShownFit(),
  };
}
