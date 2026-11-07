import { notifyWarning } from '@microquant/ui-kit/core/utils/notification-utils.tsx';

import { connectionRefusal, matchingSlots } from '../../connections.ts';
import { clearLinked, selectLinked } from '../../linked-selection.ts';
import { clearShownSelection, endShownFit } from '../../show-in-graph.ts';
import type { Point } from '../geometry.ts';
import type {
  ConnectionStart,
  ViewConnection,
  ViewWire,
} from '../view-types.ts';
import {
  connectionEdge,
  movedBox,
  pointerAt,
  wireInspected,
} from './editor-edits.ts';
import type { EditorModel } from './useEditorModel.ts';
import type { EditorSources } from './useEditorSources.ts';

/**
 * What the graph editor does as the user works on it: moves a box, draws a wire from slot to slot
 * with the same checks as the dagboard's, deletes one, opens the + menu at a double-click, shows a
 * box's or a wire's run details, with linked selection in the split, and ends Show in graph's
 * selection and fitting. Each is made anew on each render, as the view reads the latest.
 */
export function useEditorHandlers({
  dagboardNodes,
  dagboardEdges,
  addNewEdge,
  removeEdge,
  inspect,
  linking,
  setStored,
  setSlots,
  setConnecting,
  setPointer,
  pane,
  edgeOf,
}: Pick<
  EditorSources,
  | 'dagboardNodes'
  | 'dagboardEdges'
  | 'addNewEdge'
  | 'removeEdge'
  | 'inspect'
  | 'linking'
> &
  Pick<
    EditorModel,
    | 'setStored'
    | 'setSlots'
    | 'setConnecting'
    | 'setPointer'
    | 'pane'
    | 'edgeOf'
  >) {
  // A box the user moved stays where they put it, so it's no longer the layout's
  const onBoxMove = (id: string, position: Point) => {
    const nodeId = parseInt(id);
    setStored((prev) => movedBox(prev, nodeId, position));
  };
  const onConnectStart = ({ box, slot, type }: ConnectionStart) => {
    setSlots(matchingSlots(dagboardNodes, parseInt(box), slot, type));
    setConnecting(type);
  };
  const onConnectEnd = () => {
    setSlots({});
    setConnecting(undefined);
  };
  const onConnect = (connection: ViewConnection) => {
    const edge = connectionEdge(connection);
    const refusal = connectionRefusal(dagboardNodes, dagboardEdges, edge);
    if (refusal) {
      notifyWarning(refusal.title, refusal.message);
      return;
    }
    addNewEdge(edge);
  };
  const onWireDelete = (wire: ViewWire) => {
    const edge = edgeOf(wire);
    if (edge) {
      removeEdge(edge);
    }
  };
  // A double-click on the empty graph opens the + menu there, for a node at that point
  const onPaneDoubleClick = ({
    client,
    flow,
  }: {
    client: Point;
    flow: Point;
  }) => {
    const rect = pane.current?.getBoundingClientRect();
    setPointer(pointerAt(client, flow, rect));
  };
  // A box or a wire shows its run details, and in the split a box selects its panel too. A click
  // ends Show in graph's selection.
  const onBoxClick = (id: string) => {
    const nodeId = parseInt(id);
    clearShownSelection();
    inspect({ nodeId });
    if (linking) {
      selectLinked(nodeId, 'graph');
    }
  };
  const onWireClick = (wire: ViewWire) => {
    inspect(wireInspected(wire, edgeOf(wire)));
  };
  const onPaneClick = () => {
    clearShownSelection();
    if (linking) {
      clearLinked();
    }
  };
  // A move of the user's, not the view's own, ends Show in graph's fitting
  const onMoveStart = () => endShownFit();
  const onAddClose = () => setPointer(null);

  return {
    onBoxMove,
    onConnectStart,
    onConnectEnd,
    onConnect,
    onWireDelete,
    onPaneDoubleClick,
    onBoxClick,
    onWireClick,
    onPaneClick,
    onMoveStart,
    onAddClose,
  };
}
