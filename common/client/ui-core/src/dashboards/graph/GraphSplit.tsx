import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Box } from '@mantine/core';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useEscapeToSplit } from './GraphExpand.tsx';
import DashboardGraph, { PreloadGraphWhenIdle } from './LazyDashboardGraph.tsx';
import { clearLinked, useLinkedSelection } from './linked-selection.ts';
import { useBackClosesGraph } from './show-in-graph.ts';
import { Divider } from './split/Divider.tsx';
import type { Snap } from './split/divider-moves.ts';
import { LinkedTab } from './split/LinkedTab.tsx';
import { PendingGraph, PendingOverDagboard } from './split/PendingViews.tsx';
import { SnapHint } from './split/SnapHint.tsx';
import { useDagboardView } from './useDagboardView.ts';

// A view that's off: still mounted, under the other at the page's whole size, and out of sight, of
// the pointer and of the focus, with `inert` and `aria-hidden` too. Its content isn't laid out or
// drawn at all, which spares the browser the view that's off, such as the dagboard's charts
// while the graph is expanded. The visibility stays, so the pane says it's hidden.
const OFF: CSSProperties = {
  position: 'absolute',
  inset: 0,
  visibility: 'hidden',
  contentVisibility: 'hidden',
  pointerEvents: 'none',
  zIndex: -1,
};

/**
 * The dagboard's page under its toolbar: the dagboard, the graph, or both, split by a
 * divider that the pointer drags, the arrow keys, Home and End move, and a double-click puts back
 * in the middle. The split is stacked at any width, the graph above as a band and the
 * dagboard below, so that both read at their full width. Each viewer keeps its size. The toolbar's Graph
 * opens the split, and the control in the graph's corner expands the graph to the page's area and
 * back, as Escape does. The divider dragged to the top closes the graph, and to the bottom
 * expands it, as Home and End do pressed again at their end. Out of edit mode
 * the graph is the read-only one, compact unless in the full view, and with Edit on it's the
 * editor, with the dagboard's layout editable below it.
 *
 * Both views stay mounted as the view changes, the graph once it has shown, so the graph keeps
 * its viewport and the widgets their state, and both update with each run. In the split, selecting
 * a node highlights its panel, and the reverse. While a press of the toolbar waits for its frame,
 * the view to come shows as a placeholder.
 */
function GraphSplit({ children }: { children: ReactNode }) {
  // ** global state ** //
  const view = useDagboardView();
  const editing = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );
  const fullView = useLayoutStore((state) => state.dashboardFullView);
  const size = useLayoutStore((state) => state.dashboardSplitSize);
  useEscapeToSplit();
  // A phone's Back closes the graph that the error banner's Show in graph opened
  useBackClosesGraph();

  // ** local state ** //
  // The graph mounts as it first shows, and stays
  const [graphMounted, setGraphMounted] = useState(view !== 'dagboard');
  if (view !== 'dagboard' && !graphMounted) {
    setGraphMounted(true);
  }
  // Where the divider's drag would take the graph, were it released now
  const [snap, setSnap] = useState<Snap>();
  const graphPane = useRef<HTMLDivElement>(null);
  const dagboardPane = useRef<HTMLDivElement>(null);

  // ** effects ** //
  // The view that's off takes no focus and no click, before the frame that hides it. React 18 has
  // no `inert` prop
  useLayoutEffect(() => {
    if (graphPane.current) graphPane.current.inert = view === 'dagboard';
    if (dagboardPane.current) dagboardPane.current.inert = view === 'graph';
  }, [view, graphMounted]);

  // The selection links the two sides while both show
  const split = view === 'split';
  useEffect(() => {
    useLinkedSelection.setState({ linked: split });
    if (!split) {
      clearLinked();
    }
  }, [split]);
  useEffect(() => () => useLinkedSelection.setState({ linked: false }), []);

  // ** local vars ** //
  const shownSnap = split ? snap : undefined;
  const pane = (shown: boolean, share: number): CSSProperties =>
    shown
      ? {
          position: 'relative',
          flex: split ? `${share} 1 0` : '1 1 0',
          minHeight: 0,
        }
      : OFF;

  return (
    <Box
      flex="1 1 0"
      mih={0}
      miw={0}
      pos="relative"
      display="flex"
      style={{ flexDirection: 'column' }}
      data-tour="dagboard-split"
      data-view={view}
    >
      {graphMounted && (
        <Box
          ref={graphPane}
          className="display-none-during-browser-print"
          data-tour="dagboard-graph-pane"
          aria-hidden={view === 'dagboard' || undefined}
          style={pane(view !== 'dagboard', size)}
        >
          {editing ? (
            <DashboardGraph band />
          ) : (
            <DashboardGraph readOnly band compact={!fullView} />
          )}
          {shownSnap === 'close' && <SnapHint snap="close" />}
        </Box>
      )}
      <PendingGraph size={size} />
      {split && <Divider size={size} snap={shownSnap} onSnap={setSnap} />}
      {/* What the browser prints, as the dagboard, even while the graph shows alone */}
      <Box
        ref={dagboardPane}
        className={view === 'graph' ? 'shown-during-browser-print' : undefined}
        data-tour="dagboard-pane"
        aria-hidden={view === 'graph' || undefined}
        style={pane(view !== 'graph', 100 - size)}
      >
        {children}
        <PendingOverDagboard />
        {shownSnap === 'expand' && <SnapHint snap="expand" />}
      </Box>
      {split && <LinkedTab />}
      <PreloadGraphWhenIdle />
    </Box>
  );
}

export default memo(GraphSplit);
