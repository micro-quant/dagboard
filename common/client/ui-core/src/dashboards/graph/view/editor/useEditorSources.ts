import type { RuntimeDescriptor } from '@microquant/api-core';
import { useComputedColorScheme, useMantineTheme } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';

import { listingOrg } from '../../../../core/tenant/scope.ts';
import { useScope } from '../../../../core/tenant/TenantProvider.tsx';
import useRuntimes from '../../../../functions/hooks/useRuntimes.ts';
import useAllFunctions from '../../../hooks/useAllFunctions.ts';
import useDashboardContextMenu from '../../../hooks/useDashboardContextMenu.tsx';
import useDashboardStore from '../../../hooks/useDashboardStore.ts';
import { useDagboardContext } from '../../../providers/DagboardProvider/DagboardProvider.tsx';
import { useIsToolbarShown } from '../../../toolbar/useIsToolbarShown.ts';
import { useLinkedFrom, useLinkedSelection } from '../../linked-selection.ts';
import { useShownInGraph } from '../../show-in-graph.ts';
import { useGraphExpanded, useSplitOffered } from '../../useDagboardView.ts';
import { useMinimapShown } from '../Minimap.tsx';

// The catalogue's runtimes until they load, the same each time
const NO_RUNTIMES: RuntimeDescriptor[] = [];

/**
 * What the graph editor reads from outside it: the workspace, the dagboard and its run, the bricks'
 * metadata and the catalogue's runtimes, linked selection and Show in graph, the theme, and which
 * of the view's extras show, in the graph's band or in studio's editor
 */
export function useEditorSources(band: boolean) {
  const scope = useScope();
  // The toolbar has the run status
  const isToolbarShown = useIsToolbarShown();
  const openDashboardContextMenu = useDashboardContextMenu();
  const addNewEdge = useDagboardContext((s) => s.addEdge);
  const removeEdge = useDagboardContext((s) => s.removeEdge);
  const setWiresEditable = useDagboardContext((s) => s.setWiresEditable);
  const dashboardId = useDagboardContext((s) => s.dashboard.id);
  const org = useDagboardContext((s) => s.dashboard.org);
  const bucket = useDagboardContext((s) => s.dashboard.bucket);
  const dagboardNodes = useDagboardContext((s) => s.nodesById);
  const dagboardEdges = useDagboardContext((s) => s.edges);
  const valuesByNodeId = useDagboardContext((s) => s.valuesByNodeId);
  const nodeRunStates = useDagboardContext((s) => s.nodeRunStates);
  const readNodes = useDagboardContext((s) => s.readNodes);
  const inspect = useDagboardContext((s) => s.inspect);
  const inspected = useDagboardContext((s) => s.inspected);
  const functionErrors = useDashboardStore((state) => state.functionErrors);
  // The bricks' metadata, which tells a Link Brick's box from a Logic Brick's
  const { data: allFunctions } = useAllFunctions();
  const { data: runtimes = NO_RUNTIMES } = useRuntimes(
    listingOrg(scope),
    '*',
    '*'
  );
  // In the split, a node selected here highlights its panel in the dagboard, and the reverse
  const linking = useLinkedSelection((s) => s.linked) && band;
  const selectedInDagboard = useLinkedFrom('dagboard');
  const request = useShownInGraph((s) => s.request);
  const theme = useMantineTheme();
  const colorScheme = useComputedColorScheme();
  const reducedMotion = useReducedMotion();
  // The band offers the minimap only while it's expanded, and never in the split, which stays
  // uncluttered; studio's editor, in the dagboard's place, keeps it. It shows once the
  // viewer turns it on.
  const expanded = useGraphExpanded();
  const minimap = band ? expanded : true;
  const [minimapShown] = useMinimapShown();
  // The split's control, where the window has room for the split
  const expandable = useSplitOffered() && band;

  return {
    scope,
    isToolbarShown,
    openDashboardContextMenu,
    addNewEdge,
    removeEdge,
    setWiresEditable,
    dashboardId,
    org,
    bucket,
    dagboardNodes,
    dagboardEdges,
    valuesByNodeId,
    nodeRunStates,
    readNodes,
    inspect,
    inspected,
    functionErrors,
    allFunctions,
    runtimes,
    linking,
    selectedInDagboard,
    request,
    // The colour of the background's lines
    lineColor:
      (colorScheme == 'dark' && theme.colors.gray[9]) || theme.colors.gray[1],
    reducedMotion,
    minimap,
    minimapShown,
    expandable,
  };
}

/** What the graph editor reads from outside it */
export type EditorSources = ReturnType<typeof useEditorSources>;
