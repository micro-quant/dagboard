import { flushSync } from 'react-dom';
import { Button } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { focusAfterWire } from '../../../graph/view/wire-focus.ts';
import { wireId, wireLabel } from '../../../graph/view/wires.ts';
import { useDagboardContext } from '../../../providers/DagboardProvider/DagboardProvider.tsx';
import { nodeName } from './node-name.ts';
import { clickedEdge, type InspectedWire } from './wire-edges.ts';

/**
 * The editor's Delete for the wire shown, the edge that was clicked, while the graph editor shows,
 * unlocked: a tap or a click deletes it, where there's no key to press. The focus goes on to
 * the next wire in the graph, else the one before, else the wire's source box.
 */
export function DeleteWire({ inspected }: { inspected: InspectedWire }) {
  // ** global state ** //
  const editable = useDagboardContext((s) => s.wiresEditable);
  const edges = useDagboardContext((s) => s.edges);
  const removeEdge = useDagboardContext((s) => s.removeEdge);
  const inspect = useDagboardContext((s) => s.inspect);
  const nodesById = useDagboardContext((s) => s.nodesById);

  const { sourceNodeId, targetNodeId } = inspected;
  const edge = clickedEdge(edges, inspected);
  if (!editable || !edge) {
    return null;
  }
  return (
    <Button
      size="compact-sm"
      variant="light"
      color="red"
      // Its whole word, beside a long title, at a phone's width
      style={{ flexShrink: 0 }}
      leftSection={<CustomIcon icon="tabler:trash" size="xs" />}
      // The focus goes where the keys' Delete on the wire takes it, rather than falling to the page
      // as the panel closes
      onClick={() => {
        const refocus = focusAfterWire(wireId(edge), `${sourceNodeId}`);
        flushSync(() => {
          removeEdge(edge);
          inspect(null);
        });
        refocus();
      }}
      aria-label={t('Delete the wire {name}', {
        name: wireLabel(
          nodeName(nodesById[sourceNodeId], sourceNodeId),
          edge.sourceVariableName,
          nodeName(nodesById[targetNodeId], targetNodeId),
          edge.targetVariableName
        ),
      })}
      data-tour="inspect-delete-wire"
    >
      {t('Delete')}
    </Button>
  );
}
