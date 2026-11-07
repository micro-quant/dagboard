// What the graph editor's gestures produce: the layout a box's drag leaves, the edge a wire drawn
// by hand makes, what a click on a wire inspects, and the points in the pane that the + menus
// open at.
import type { Edge as DagboardEdge } from '@microquant/model/dashboards/types/DashboardWrapper';

import type { Inspected } from '../../../providers/DagboardProvider/utils/dagboard-state.ts';
import type { GraphPointer } from '../../GraphAdd.tsx';
import type { AdditionalNodeProps } from '../../graph-model.ts';
import type { Point } from '../geometry.ts';
import type { ViewConnection, ViewWire } from '../view-types.ts';

/** The part of the pane's bounding box that a point in it is measured from */
type PaneRect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

/**
 * The layout once the user moved a box to `position`: the box stays where they put it, with its
 * handles' sides as they were, so it's no longer the layout's
 */
export function movedBox(
  prev: Record<number, AdditionalNodeProps>,
  nodeId: number,
  position: Point
): Record<number, AdditionalNodeProps> {
  return {
    ...prev,
    [nodeId]: {
      position,
      sourcePosition: prev[nodeId]!.sourcePosition,
      targetPosition: prev[nodeId]!.targetPosition,
    },
  };
}

/** The dagboard's edge that a wire drawn from an output's handle to an input's makes */
export function connectionEdge(connection: ViewConnection): DagboardEdge {
  return {
    sourceNodeId: parseInt(connection.source),
    sourceVariableName: connection.sourceHandle,
    targetNodeId: parseInt(connection.target),
    targetVariableName: connection.targetHandle,
  };
}

/** What a click on a wire shows the run details of: its two boxes, and its edge where it has one */
export function wireInspected(
  wire: ViewWire,
  edge: DagboardEdge | undefined
): Inspected {
  return {
    sourceNodeId: parseInt(wire.source),
    targetNodeId: parseInt(wire.target),
    ...(edge && {
      edge: {
        sourceVariableName: edge.sourceVariableName,
        targetVariableName: edge.targetVariableName,
      },
    }),
  };
}

/**
 * Where a double-click on the empty graph opens the + menu: the click's point in the pane, whose
 * bounding box is `rect`, and in the graph's own coordinates
 */
export function pointerAt(
  client: Point,
  flow: Point,
  rect: Pick<PaneRect, 'left' | 'top'> | undefined
): GraphPointer {
  return {
    left: client.x - (rect?.left ?? 0),
    top: client.y - (rect?.top ?? 0),
    position: flow,
  };
}

/** The middle of the pane, whose bounding box is `rect`, on the screen */
export function paneMiddle(rect: PaneRect | undefined): Point {
  return {
    x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2,
    y: (rect?.top ?? 0) + (rect?.height ?? 0) / 2,
  };
}
