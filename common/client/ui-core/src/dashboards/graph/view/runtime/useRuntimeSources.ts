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
import { useKindLegend } from '../../GraphLegend.tsx';
import { useLinkedFrom, useLinkedSelection } from '../../linked-selection.ts';
import { useShownInGraph } from '../../show-in-graph.ts';
import { useGraphExpanded, useSplitOffered } from '../../useDagboardView.ts';

// The catalogue's runtimes until they load, the same each time
const NO_RUNTIMES: RuntimeDescriptor[] = [];

/**
 * What the read-only graph reads from outside it: the workspace, the dagboard and its run, the
 * bricks' metadata and the catalogue's runtimes, linked selection and Show in graph, the theme, and
 * which of the view's extras show in the graph's band
 */
export function useRuntimeSources(band: boolean) {
  const scope = useScope();
  // The toolbar has the run status
  const isToolbarShown = useIsToolbarShown();
  const openDashboardContextMenu = useDashboardContextMenu();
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
  // The band offers the minimap only while it's expanded, and never in the split, and it
  // shows once the viewer turns it on
  const expanded = useGraphExpanded();
  const minimap = band && expanded;
  // The compact graph's colours, which its control in the zoom bar hides or shows again
  const [kindsShown, setKindsShown] = useKindLegend();
  // The split's control, where the window has room for the split
  const expandable = useSplitOffered() && band;

  return {
    scope,
    isToolbarShown,
    openDashboardContextMenu,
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
    theme,
    colorScheme,
    reducedMotion,
    minimap,
    kindsShown,
    setKindsShown,
    expandable,
  };
}

export type RuntimeSources = ReturnType<typeof useRuntimeSources>;
