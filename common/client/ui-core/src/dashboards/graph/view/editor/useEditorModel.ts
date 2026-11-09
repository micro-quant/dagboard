import { useCallback, useMemo, useRef, useState } from 'react';

import type { MatchingSlots } from '../../connections.ts';
import type { GraphPointer } from '../../GraphAdd.tsx';
import { computeErrorsOf } from '../../graph-model.ts';
import { useStableBoxes } from '../../stable-boxes.ts';
import { useStoredLayout } from '../../stored-layout.ts';
import type {
  BoxMeasure,
  ConnectionStart,
  GraphViewHandle,
  ViewWire,
} from '../view-types.ts';
import { edgeOfWire, editorBoxes, editorWires } from './editor-boxes.ts';
import type { EditorSources } from './useEditorSources.ts';

const NO_MEASURES: ReadonlyMap<string, BoxMeasure> = new Map();

/**
 * The graph editor's own state, and what it draws from it: the view and its pane, what the view
 * measured, the layout the browser keeps, the wire being drawn, the lock and the + menu's place,
 * and the boxes and wires
 */
export function useEditorModel({
  scope,
  dashboardId,
  org,
  bucket,
  dagboardNodes,
  dagboardEdges,
  valuesByNodeId,
  nodeRunStates,
  functionErrors,
  allFunctions,
  runtimes,
}: EditorSources) {
  const view = useRef<GraphViewHandle>(null);
  const pane = useRef<HTMLDivElement>(null);
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });
  // What the view measured of each box: its size and its handles
  const [measures, setMeasures] = useState(NO_MEASURES);
  // The boxes the layout placed stay clear of the taller ones above them
  const measuredHeight = useCallback(
    (nodeId: number) => measures.get(`${nodeId}`)?.height,
    [measures]
  );
  // Each dagboard's own layout, by its org, bucket and name; the workspace's own bucket's dagboards
  // read the one the browser kept by name alone
  const place = useMemo(
    () => ({ org, bucket, id: dashboardId }),
    [org, bucket, dashboardId]
  );
  const [stored, setStored, resetLayout] = useStoredLayout(
    place,
    dagboardNodes,
    dagboardEdges,
    measuredHeight,
    bucket === scope.privateBucket
  );
  // While a wire is drawn: the slots it can end at, and the kind of handle it started at
  const [slots, setSlots] = useState<MatchingSlots>({});
  const [connecting, setConnecting] = useState<ConnectionStart['type']>();
  // Locked, nothing drags, connects or deletes
  const [locked, setLocked] = useState(false);
  // Where a double-click opened the + menu
  const [pointer, setPointer] = useState<GraphPointer | null>(null);

  const computeErrors = useMemo(
    () => computeErrorsOf(valuesByNodeId),
    [valuesByNodeId]
  );
  const builtBoxes = useMemo(
    () =>
      editorBoxes(stored, {
        functionErrors,
        computeErrors,
        nodeRunStates,
        slots,
        connecting,
        scope,
        functions: allFunctions?.items,
        runtimes,
        measures,
      }),
    [
      stored,
      functionErrors,
      computeErrors,
      nodeRunStates,
      slots,
      connecting,
      scope,
      allFunctions,
      runtimes,
      measures,
    ]
  );
  const boxes = useStableBoxes(builtBoxes);
  const byId = useMemo(
    () => new Map(boxes.map((box) => [box.id, box])),
    [boxes]
  );
  // The view fits the boxes once it has measured them all
  const ready = boxes.every((box) => measures.has(box.id));
  // Each edge's wire, from its output's handle to its input's, once both are measured
  const wires = useMemo(
    () => editorWires(dagboardEdges, byId, measures, nodeRunStates),
    [dagboardEdges, byId, measures, nodeRunStates]
  );
  const edgeOf = (wire: ViewWire) => edgeOfWire(dagboardEdges, wire);

  return {
    view,
    pane,
    paneSize,
    setPaneSize,
    measures,
    setMeasures,
    setStored,
    resetLayout,
    // Whether the layout holds a place the user chose, which Reset layout would forget: a box
    // they moved or added at a point, rather than one the layout placed
    userPlaced: Object.values(stored).some((node) => !node.auto),
    setSlots,
    setConnecting,
    locked,
    setLocked,
    pointer,
    setPointer,
    boxes,
    byId,
    ready,
    wires,
    edgeOf,
  };
}

/** The graph editor's own state, and what it draws */
export type EditorModel = ReturnType<typeof useEditorModel>;
