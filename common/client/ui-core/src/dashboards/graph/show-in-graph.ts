import { useEffect } from 'react';
import type { Edge } from '@microquant/model/dashboards/types/DashboardWrapper';
import { useRouter } from '@tanstack/react-router';
import { create } from 'zustand';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useReadOnlyScreen } from '../edit-mode/read-only-screen.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { useIsToolbarShown } from '../toolbar/useIsToolbarShown.ts';
import { switchSoon } from '../toolbar/view-switch.ts';
import { useDagboardView, useSplitOffered } from './useDagboardView.ts';

/** What the graph shows once Show in graph asks for it, and its boxes are measured */
interface Request {
  /** The boxes the view fits: the failed ones and their direct inputs */
  fit: number[];
  /** The box selected, and whose run details open */
  selected: number;
  /** The failed boxes, which pulse once */
  pulse: number[];
  /** One more for each request, so the same one shows again */
  count: number;
  /** Once the graph has fitted the view to it */
  done: boolean;
  /**
   * The sizes of its boxes and of the graph's pane when it last fitted the view, which fits again
   * as they change, since the editor's boxes grow once their slots draw
   */
  sizes?: string;
  /**
   * Once the user moves the view or clicks in the graph, or the graph closes, after which it fits
   * the view no more
   */
  ended?: boolean;
}

interface ShowInGraph {
  request?: Request;
  /** The box Show in graph selected, which keeps its ring until a click in the graph */
  selected?: number;
  /** Whether the history has the entry that a phone's Back takes, which closes the graph it opened */
  backEntry: boolean;
}

/**
 * The error banner's Show in graph: it opens the graph as the toolbar's Graph does, as it
 * was closed, split or expanded, or on a phone alone, keeping the graph as it is when it
 * shows already, selects the first failed box, fits the view to the failed boxes and their direct
 * inputs, pulses them once, and opens the first's run details.
 */
export const useShownInGraph = create<ShowInGraph>(() => ({
  backEntry: false,
}));

// The history state's key of the entry Show in graph adds on a phone
const BACK_ENTRY = 'dagboardGraphShown';

/** Whether the history's entry, by its `state`, is the one Show in graph added */
function isBackEntry(state: object): boolean {
  return (state as Record<string, unknown>)[BACK_ENTRY] === true;
}

/** `nodeIds` and the nodes with a wire into one of them */
function withDirectInputs(nodeIds: number[], edges: Edge[]): number[] {
  const inputs = edges
    .filter((edge) => nodeIds.includes(edge.targetNodeId))
    .map((edge) => edge.sourceNodeId);
  return [...new Set([...nodeIds, ...inputs])];
}

/**
 * Show in graph for the failed nodes `nodeIds`, the first selected, where the page can show the
 * graph: beside the toolbar, and without it, as in studio, in edit mode, whose Graph takes the
 * dagboard's place. Elsewhere undefined, as on a phone's screen out of edit mode, which shows no graph.
 */
export function useShowInGraph(): ((nodeIds: number[]) => void) | undefined {
  // ** global state ** //
  const isToolbarShown = useIsToolbarShown();
  const readOnlyScreen = useReadOnlyScreen();
  const editMode = useLayoutStore((state) => state.dashboardEditMode);
  const view = useDagboardView();
  const splitOffered = useSplitOffered();
  const edges = useDagboardContext((s) => s.edges);
  const inspect = useDagboardContext((s) => s.inspect);
  const router = useRouter();

  if (readOnlyScreen || (!isToolbarShown && editMode === undefined)) {
    return undefined;
  }
  return (nodeIds) => {
    const [selected] = nodeIds;
    if (selected === undefined) {
      return;
    }
    const show = () => {
      const count = (useShownInGraph.getState().request?.count ?? 0) + 1;
      useShownInGraph.setState({
        request: {
          fit: withDirectInputs(nodeIds, edges),
          selected,
          pulse: nodeIds,
          count,
          done: false,
        },
        selected: undefined,
      });
      inspect({ nodeId: selected });
    };
    // The graph as it is, where it shows already
    const shown = isToolbarShown ? view !== 'dagboard' : editMode === 'graph';
    if (shown) {
      show();
      return;
    }
    const layout = useLayoutStore.getState();
    // As the toolbar's Graph does: its press paints first
    switchSoon(
      {
        button: 'graph',
        editing: editMode !== undefined,
        graphOn: true,
        view: !isToolbarShown
          ? view
          : layout.dashboardSplit && splitOffered
            ? 'split'
            : 'graph',
      },
      () => {
        if (editMode !== undefined) {
          layout.setDashboardEditMode('graph');
        } else {
          layout.setDashboardGraphShown(true);
        }
        show();
        // A phone's Back closes the graph alone that this opened
        if (isToolbarShown && !splitOffered) {
          const { location } = router.history;
          router.history.push(location.href, {
            ...location.state,
            [BACK_ENTRY]: true,
          });
          useShownInGraph.setState({ backEntry: true });
        }
      }
    );
  };
}

/**
 * On a phone, Back after Show in graph closes the graph it opened, and the graph closed another way
 * takes its history entry back, so Back then leaves the page as before
 */
export function useBackClosesGraph() {
  // ** global state ** //
  const router = useRouter();
  const view = useDagboardView();

  // ** effects ** //
  useEffect(
    () =>
      router.history.subscribe(() => {
        if (
          useShownInGraph.getState().backEntry &&
          !isBackEntry(router.history.location.state)
        ) {
          useShownInGraph.setState({ backEntry: false });
          const layout = useLayoutStore.getState();
          if (layout.dashboardEditMode !== undefined) {
            layout.setDashboardEditMode('layout');
          } else {
            layout.setDashboardGraphShown(false);
          }
        }
      }),
    [router]
  );
  useEffect(() => {
    if (
      view === 'dagboard' &&
      useShownInGraph.getState().backEntry &&
      isBackEntry(router.history.location.state)
    ) {
      useShownInGraph.setState({ backEntry: false });
      router.history.back();
    }
  }, [view, router]);
  useEffect(() => () => useShownInGraph.setState({ backEntry: false }), []);
}

/** Whether Show in graph selected `nodeId`, whose box then has the selection's ring */
export function useIsShownSelected(nodeId: number): boolean {
  return useShownInGraph((s) => s.selected === nodeId);
}

/** The count of Show in graph's request while `nodeId`'s box pulses, else 0 */
export function useShownPulse(nodeId: number): number {
  return useShownInGraph((s) =>
    s.request?.done && s.request.pulse.includes(nodeId) ? s.request.count : 0
  );
}

/**
 * The request, once the graph has fitted the view to it, at `sizes`: the first time, its box
 * selected, and its failed boxes pulsing
 */
export function requestShown(count: number, sizes: string) {
  useShownInGraph.setState((s) =>
    s.request?.count !== count
      ? {}
      : s.request.done
        ? { request: { ...s.request, sizes } }
        : {
            request: { ...s.request, done: true, sizes },
            selected: s.request.selected,
          }
  );
}

/**
 * Ends the request's fitting, as the user moves the graph's view, or, once it's fitted, as the graph
 * closes, so the graph opened again later keeps its own view
 */
export function endShownFit({ fitted = false } = {}) {
  const { request } = useShownInGraph.getState();
  if (request && !request.ended && (request.done || !fitted)) {
    useShownInGraph.setState({ request: { ...request, ended: true } });
  }
}

/** A box's pulse, once it has run */
export function pulseEnded(nodeId: number) {
  useShownInGraph.setState((s) =>
    s.request
      ? {
          request: {
            ...s.request,
            pulse: s.request.pulse.filter((id) => id !== nodeId),
          },
        }
      : {}
  );
}

/** Ends Show in graph's selection and its fitting, as a click in the graph does */
export function clearShownSelection() {
  endShownFit();
  if (useShownInGraph.getState().selected !== undefined) {
    useShownInGraph.setState({ selected: undefined });
  }
}
