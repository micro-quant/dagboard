// What the graph editor draws: its boxes, each where the layout puts it at the size the view
// measured, and its wires, from an output's handle to an input's.
import type { RuntimeDescriptor } from '@microquant/api-core';
import type { FunctionsMetadataJson } from '@microquant/contracts/shared/faasd';
import type {
  Edge as DagboardEdge,
  ErrorValue,
  NodeType as DagboardNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';

import type { Scope } from '../../../../core/tenant/scope.ts';
import type { NodeRunState } from '../../../providers/DagboardProvider/utils/runProgress.ts';
import type { MatchingSlots } from '../../connections.ts';
import {
  constructBoxData,
  type AdditionalNodeProps,
  type BoxData,
} from '../../graph-model.ts';
import { boxKindOf, kindColor } from '../../RuntimeBox.tsx';
import { wireStateOf } from '../../wire-state.ts';
import type { BoxMeasure, ViewBox, ViewWire } from '../view-types.ts';
import { wireId, wireLabel } from '../wires.ts';

const NO_SLOTS = { inputs: [], outputs: [] };

/** One of the editor's boxes: the view's box, with what its box draws */
export type EditorViewBox = ViewBox & { data: BoxData };

/** What the editor's boxes are drawn from, besides the layout */
export interface EditorBoxSources {
  /** The bricks that failed to load, by their nodes' ids */
  functionErrors: { [key: string]: string };
  computeErrors: Record<number, ErrorValue>;
  nodeRunStates: Record<number, NodeRunState>;
  /** While a wire is drawn, the slots it can end at */
  slots: MatchingSlots;
  /** While a wire is drawn, the kind of handle it started at */
  connecting: 'source' | 'target' | undefined;
  scope: Scope;
  functions: FunctionsMetadataJson['items'] | undefined;
  runtimes: readonly RuntimeDescriptor[];
  /** What the view measured of each box, by its id */
  measures: ReadonlyMap<string, BoxMeasure>;
}

/**
 * Each node's box, at its place in the layout, with the size the view measured, or none until it
 * has, and its kind's colour in the minimap
 */
export function editorBoxes(
  stored: Record<number, DagboardNode & AdditionalNodeProps>,
  {
    functionErrors,
    computeErrors,
    nodeRunStates,
    slots,
    connecting,
    scope,
    functions,
    runtimes,
    measures,
  }: EditorBoxSources
): EditorViewBox[] {
  const failed = Object.keys(functionErrors).map((key) => parseInt(key));
  return Object.entries(stored).map(([nodeIdStr, node]) => {
    const nodeId = parseInt(nodeIdStr);
    const data = constructBoxData(
      nodeId,
      node,
      failed.includes(nodeId),
      computeErrors,
      nodeRunStates[nodeId],
      slots[nodeId] ?? NO_SLOTS,
      connecting,
      scope,
      false,
      false,
      functions,
      runtimes
    );
    const measure = measures.get(nodeIdStr);
    return {
      id: nodeIdStr,
      rect: {
        ...node.position,
        width: measure?.width ?? 0,
        height: measure?.height ?? 0,
      },
      color: kindColor(boxKindOf(data)),
      data,
    };
  });
}

/**
 * Each edge's wire, from its output's handle to its input's, once both boxes are measured, with
 * its source's run state and the label that names it for screen readers
 */
export function editorWires(
  edges: DagboardEdge[],
  byId: ReadonlyMap<string, EditorViewBox>,
  measures: ReadonlyMap<string, BoxMeasure>,
  nodeRunStates: Record<number, NodeRunState>
): ViewWire[] {
  return edges.flatMap((edge): ViewWire[] => {
    const source = byId.get(`${edge.sourceNodeId}`);
    const target = byId.get(`${edge.targetNodeId}`);
    const output = measures
      .get(`${edge.sourceNodeId}`)
      ?.handles.find(
        ({ type, slot }) =>
          type === 'source' && slot === edge.sourceVariableName
      );
    const input = measures
      .get(`${edge.targetNodeId}`)
      ?.handles.find(
        ({ type, slot }) =>
          type === 'target' && slot === edge.targetVariableName
      );
    if (!source || !target || !output || !input) {
      return [];
    }
    return [
      {
        id: wireId(edge),
        source: source.id,
        target: target.id,
        from: { x: source.rect.x + output.x, y: source.rect.y + output.y },
        to: { x: target.rect.x + input.x, y: target.rect.y + input.y },
        state: wireStateOf(nodeRunStates[edge.sourceNodeId]),
        label: wireLabel(
          source.data.label,
          edge.sourceVariableName,
          target.data.label,
          edge.targetVariableName
        ),
      },
    ];
  });
}

/** The dagboard's edge that a wire draws */
export function edgeOfWire(
  edges: DagboardEdge[],
  wire: ViewWire
): DagboardEdge | undefined {
  return edges.find((edge) => wireId(edge) === wire.id);
}
