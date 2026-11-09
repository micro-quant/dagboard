// The graph editor's layout: where the user put each node, kept in this browser for each dagboard,
// and where a node goes that the user hasn't moved.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  Edge as DagboardEdge,
  NodeType as DagboardNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { isEqual } from 'lodash-es';

import {
  forgetPlacedOnGraph,
  placedOnGraph,
} from '../edit-mode/placement.ts';
import {
  forgetLayout,
  readLayout,
  storedLayoutKey,
  writeLayout,
  type LayoutPlace,
} from './layout-storage.ts';
import {
  dfsTraversal,
  sortNodes,
  type AdditionalNodeProps,
} from './graph-model.ts';

/**
 * The editor's layout of the dagboard's nodes: each node where the user put it, as this browser
 * keeps it, or where it was added on the graph, or else where `getAdditionalProps` puts it. Gives
 * the nodes with their positions, the setter that moves them, and the reset that forgets them. The
 * nodes it placed move down off taller boxes as `heightOf` measures them. Each dagboard has its own,
 * by its org, bucket and name, and a dagboard of the workspace's own bucket (`legacy`) reads the
 * one the browser kept by its name alone once.
 */
export function useStoredLayout(
  place: LayoutPlace,
  nodesById: Record<number, DagboardNode>,
  edges: DagboardEdge[],
  heightOf?: (nodeId: number) => number | undefined,
  legacy = false
): [
  Record<number, DagboardNode & AdditionalNodeProps>,
  (
    val:
      | Record<number, AdditionalNodeProps>
      | ((
          prevState: Record<number, AdditionalNodeProps>
        ) => Record<number, AdditionalNodeProps>)
  ) => void,
  () => void,
] {
  const { org, bucket, id: dashboardId } = place;
  // The layout with the dagboard it's of. The page stays mounted as another dagboard opens in
  // its place, so the layout is read again for it, before anything writes one dagboard's layout
  // under the other's key. Read, it keeps only the places of the dagboard's nodes.
  const key = storedLayoutKey(place);
  const [kept, setKept] = useState(() => ({
    key,
    layout: ofNodes(readLayout(place, legacy) ?? {}, nodesById),
  }));
  let current = kept;
  if (kept.key !== key) {
    current = {
      key,
      layout: ofNodes(readLayout(place, legacy) ?? {}, nodesById),
    };
    setKept(current);
  }
  const additionalPropsByNodeId = current.layout;
  const setAdditionalPropsByNodeId = useCallback(
    (
      val:
        | Record<number, AdditionalNodeProps>
        | ((
            prevState: Record<number, AdditionalNodeProps>
          ) => Record<number, AdditionalNodeProps>)
    ) =>
      setKept((prev) => ({
        key: prev.key,
        layout: typeof val === 'function' ? val(prev.layout) : val,
      })),
    []
  );

  // Once the layout keeps the nodes, each added one included, it forgets where they were added
  useEffect(() => {
    writeLayout({ org, bucket, id: dashboardId }, additionalPropsByNodeId);
    Object.keys(nodesById).forEach((nodeId) =>
      forgetPlacedOnGraph(dashboardId, parseInt(nodeId))
    );
  }, [additionalPropsByNodeId, nodesById, org, bucket, dashboardId]);

  return useMemo(() => {
    // A node just added goes where it was added on the graph: at the pointer, or in the middle
    // of the graph in view. One added elsewhere gets the automatic layout's place. Either way,
    // a place kept under its id is a removed node's, which it doesn't take.
    const placed = { ...additionalPropsByNodeId };
    Object.keys(nodesById).forEach((nodeIdStr) => {
      const nodeId = parseInt(nodeIdStr);
      const added = placedOnGraph(dashboardId, nodeId);
      if (added === null) {
        delete placed[nodeId];
      } else if (added !== undefined) {
        placed[nodeId] = {
          position: added,
          targetPosition: 'left',
          sourcePosition: 'right',
        };
      }
    });
    // The places of the nodes that left the dagboard stay, so that a node Discard puts back
    // comes back where it was
    const additionalProps = {
      ...withoutNodes(placed, nodesById),
      ...getAdditionalProps(nodesById, edges, placed, heightOf),
    };
    if (!isEqual(additionalProps, additionalPropsByNodeId)) {
      setAdditionalPropsByNodeId(additionalProps);
    }
    return [
      Object.entries(nodesById).reduce(
        (
          m: Record<number, DagboardNode & AdditionalNodeProps>,
          [nodeIdStr, node]
        ) => {
          const nodeId = parseInt(nodeIdStr);
          m[nodeId] = { ...node, ...additionalProps[nodeId]! };
          return m;
        },
        {}
      ),
      setAdditionalPropsByNodeId,
      () => {
        forgetLayout({ org, bucket, id: dashboardId }, legacy);
        setAdditionalPropsByNodeId({});
      },
    ];
  }, [
    nodesById,
    edges,
    additionalPropsByNodeId,
    setAdditionalPropsByNodeId,
    org,
    bucket,
    dashboardId,
    heightOf,
    legacy,
  ]);
}

/** The places of `layout` that are of nodes in `nodesById` */
function ofNodes(
  layout: Record<number, AdditionalNodeProps>,
  nodesById: Record<number, DagboardNode>
): Record<number, AdditionalNodeProps> {
  return Object.fromEntries(
    Object.entries(layout).filter(([nodeId]) => nodesById[+nodeId] !== undefined)
  );
}

/** The places of `layout` that are of no node in `nodesById` */
function withoutNodes(
  layout: Record<number, AdditionalNodeProps>,
  nodesById: Record<number, DagboardNode>
): Record<number, AdditionalNodeProps> {
  return Object.fromEntries(
    Object.entries(layout).filter(([nodeId]) => nodesById[+nodeId] === undefined)
  );
}

/** How tall a box is before the view has measured it: its head, and a row for each slot */
function estimatedHeight(node: DagboardNode): number {
  // derived from manually inspecting a node's height in the browser and comparing 2 nodes with
  // different numbers of inputs and/or outputs
  const nodeBaseHeight = 183;
  return nodeBaseHeight + 41 * Math.max(node.inputs.length, node.outputs.length);
}

/**
 * Where each node goes: where the layout kept it, or, for a node it has no place for yet, at the
 * bottom of its depth's column. The nodes the layout placed (`auto`) that the user hasn't moved stay
 * in their column one under another, each moved down off the box above it where that box is taller
 * than it was placed for, as `heightOf` measures it.
 */
export function getAdditionalProps(
  nodes: Record<number, DagboardNode>,
  edges: DagboardEdge[],
  additionalPropsByNodeId: Record<number, AdditionalNodeProps>,
  heightOf: (nodeId: number) => number | undefined = () => undefined,
  direction = 'LR'
): Record<number, AdditionalNodeProps> {
  const isHorizontal = direction === 'LR';
  const runningHeightPerDepth: { [key: number]: number } = {};
  const nodeWidth = 300;
  const nodeHeightBuffer = 20;
  const nodeHeight = (nodeId: number) =>
    (heightOf(nodeId) ?? estimatedHeight(nodes[nodeId]!)) + nodeHeightBuffer;
  // An edge to or from a node that isn't in the dagboard has nothing to lay out
  const knownEdges = edges.filter(
    (edge) => nodes[edge.sourceNodeId] && nodes[edge.targetNodeId]
  );
  const sortedTraversal = sortNodes(
    dfsTraversal(nodes, knownEdges),
    knownEdges
  );

  sortedTraversal.forEach(({ nodeId, depth }) => {
    const node = nodes[nodeId];
    const additionalProps = additionalPropsByNodeId[nodeId];
    if (node == null || additionalProps == null) {
      return;
    }

    runningHeightPerDepth[depth] = Math.max(
      runningHeightPerDepth[depth] || 0,
      additionalProps.position.y + nodeHeight(nodeId)
    );
  });

  const finalAdditionalPropsByNodeId = sortedTraversal.reduce(
    (m: Record<number, AdditionalNodeProps>, curr) => {
      const { nodeId, depth } = curr || {};
      const additionalProps = additionalPropsByNodeId[nodeId];
      if (additionalProps == undefined) {
        // We are shifting the dagre node position (anchor=center center) to the top left
        // so it matches the box's anchor point (top left).
        const nextY = runningHeightPerDepth[depth] || 0;
        const newAdditionalProps: AdditionalNodeProps = {
          position: {
            x: depth * 440 - nodeWidth / 2,
            y: nextY,
          },
          targetPosition: isHorizontal ? 'left' : 'top',
          sourcePosition: isHorizontal ? 'right' : 'bottom',
          auto: true,
        };
        runningHeightPerDepth[depth] = nextY + nodeHeight(nodeId);

        m[nodeId] = newAdditionalProps;
      } else {
        m[nodeId] = additionalProps;
      }

      return m;
    },
    {}
  );

  // Each column's placed nodes from the top, in the order they were placed where two are level
  const columns: { nodeId: number; y: number }[][] = [];
  sortedTraversal.forEach(({ nodeId, depth }) => {
    const props = finalAdditionalPropsByNodeId[nodeId]!;
    if (props.auto) {
      (columns[depth] ??= []).push({ nodeId, y: props.position.y });
    }
  });
  columns.forEach((column) => {
    let bottom = -Infinity;
    [...column]
      .sort((a, b) => a.y - b.y)
      .forEach(({ nodeId, y }) => {
        const props = finalAdditionalPropsByNodeId[nodeId]!;
        if (bottom > y) {
          finalAdditionalPropsByNodeId[nodeId] = {
            ...props,
            position: { ...props.position, y: bottom },
          };
        }
        bottom = Math.max(y, bottom) + nodeHeight(nodeId);
      });
  });

  return finalAdditionalPropsByNodeId;
}
