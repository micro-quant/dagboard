import { useMemo, useRef, useState } from 'react';

import { boxKindOf, kindColor } from '../../box-kind.ts';
import {
  computeErrorsOf,
  constructBoxData,
  graphEdges,
  runtimePositions,
} from '../../graph-model.ts';
import { runtimeBoxSize, slotRowMiddle } from '../../runtime-box.ts';
import { useStableBoxes } from '../../stable-boxes.ts';
import type { GraphViewHandle, ViewBox, ViewWire } from '../GraphView.tsx';
import { sourceAnchor, targetAnchor, wireLabel } from '../wires.ts';
import type { RuntimeSources } from './useRuntimeSources.ts';

/**
 * The read-only graph's own state, and what it draws from it: the view and its pane, the pane's
 * size, and the boxes, laid out by `runtimePositions`, with their edges and wires
 */
export function useRuntimeModel(
  {
    scope,
    dagboardNodes,
    dagboardEdges,
    valuesByNodeId,
    nodeRunStates,
    functionErrors,
    allFunctions,
    runtimes,
  }: RuntimeSources,
  compact: boolean
) {
  const view = useRef<GraphViewHandle>(null);
  const pane = useRef<HTMLDivElement>(null);
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });

  const computeErrors = useMemo(
    () => computeErrorsOf(valuesByNodeId),
    [valuesByNodeId]
  );
  const builtBoxes = useMemo(() => {
    const sizeOf = (nodeId: number) =>
      runtimeBoxSize(dagboardNodes[nodeId]!, compact);
    const positions = runtimePositions(dagboardNodes, dagboardEdges, (node) =>
      runtimeBoxSize(node, compact)
    );
    const failed = Object.keys(functionErrors).map((key) => parseInt(key));
    return Object.entries(dagboardNodes).map(([nodeIdStr, node]) => {
      const nodeId = parseInt(nodeIdStr);
      const data = constructBoxData(
        nodeId,
        node,
        failed.includes(nodeId),
        computeErrors,
        nodeRunStates[nodeId],
        { inputs: [], outputs: [] },
        undefined,
        scope,
        true,
        compact,
        allFunctions?.items,
        runtimes
      );
      return {
        id: nodeIdStr,
        rect: { ...positions[nodeId]!, ...sizeOf(nodeId) },
        color: kindColor(boxKindOf(data)),
        data,
      };
    });
  }, [
    dagboardNodes,
    dagboardEdges,
    functionErrors,
    computeErrors,
    nodeRunStates,
    scope,
    compact,
    allFunctions,
    runtimes,
  ]);
  const boxes = useStableBoxes(builtBoxes);
  const byId = useMemo(
    () => new Map(boxes.map((box) => [box.id, box])),
    [boxes]
  );
  const edges = useMemo(
    () => graphEdges(dagboardEdges, compact, nodeRunStates),
    [dagboardEdges, compact, nodeRunStates]
  );
  // Each edge's wire, from its output's row to its input's, or compact, box to box
  const wires = useMemo(
    () =>
      edges.flatMap(
        (edge): ViewWire[] => {
          const source = byId.get(edge.source);
          const target = byId.get(edge.target);
          if (!source || !target) {
            return [];
          }
          const top = (
            box: (typeof boxes)[number],
            slots: { name: string }[],
            slot: string | null | undefined
          ) => {
            if (compact) {
              return box.rect.height / 2;
            }
            const index = slots.findIndex(({ name }) => name === slot);
            return index < 0 ? undefined : slotRowMiddle(index);
          };
          const from = top(source, source.data.node.outputs, edge.sourceHandle);
          const to = top(target, target.data.node.inputs, edge.targetHandle);
          if (from === undefined || to === undefined) {
            return [];
          }
          return [
            {
              id: edge.id,
              source: edge.source,
              target: edge.target,
              from: sourceAnchor(source.rect, from),
              to: targetAnchor(target.rect, to),
              state: edge.state,
              label: wireLabel(
                source.data.label,
                compact ? undefined : edge.sourceHandle,
                target.data.label,
                compact ? undefined : edge.targetHandle
              ),
            },
          ];
        }
      ),
    [edges, compact, byId]
  );
  const viewBoxes: ViewBox[] = boxes;

  return {
    view,
    pane,
    paneSize,
    setPaneSize,
    boxes,
    byId,
    edges,
    wires,
    viewBoxes,
  };
}

export type RuntimeModel = ReturnType<typeof useRuntimeModel>;
