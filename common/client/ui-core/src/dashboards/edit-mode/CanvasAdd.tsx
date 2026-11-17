import { memo, useEffect, useId } from 'react';
import { Box, rem } from '@mantine/core';

import { cornerControl } from '../../core/overlays/corner-cards.ts';
import { TIP_SHEET_HEIGHT } from '../../core/tips/useTipPlacement.ts';
import { useDagboardView } from '../graph/useDagboardView.ts';
import { MINIMAP_HEIGHT } from '../graph/view/Minimap.tsx';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import AddMenu from './AddMenu.tsx';
import FirstBrickCallout, {
  useFirstBrickCallout,
} from './FirstBrickCallout.tsx';
import { inGraphMiddle, inSelectedPanel, selectPanel } from './placement.ts';
import { useIsGraphInPlace, useIsLayoutMode } from './useIsLayoutMode.ts';

// From the corner of what it floats over
const MARGIN = 24;
// The +, an xl ActionIcon
const SIZE = 44;

/** How much of the bottom of what it floats over the + covers, `bottom` px from it, with a gap above it. */
const clearance = (bottom: number) =>
  `calc(${rem(bottom + SIZE + 8)} + var(${TIP_SHEET_HEIGHT}, 0px))`;

/**
 * How much of the dagboard's bottom the + covers, with a gap above it, as the dagboard's scroll
 * padding while the + floats over it, so that a control the browser scrolls into view, as Tab
 * does, stays clear of it
 */
export const CANVAS_ADD_CLEARANCE = clearance(MARGIN);
// Above the graph's minimap, 15 px from the graph's corner, as its zoom bar is on the other side
const ABOVE_MINIMAP = 15 + MINIMAP_HEIGHT + 16;

/**
 * The page's one + while Edit is on, whose menu adds an Input, Logic, Link or Viz
 * Brick. It floats at the dagboard's bottom right while the dagboard shows, alone or in the
 * split, and at the graph's bottom right while the graph shows without it: expanded, alone
 * on a phone, or in the dagboard's place, as in studio. The page has one of each, `on` the
 * dagboard and on the graph editor, and the one where it floats shows.
 * An Input Brick goes with the dagboard's inputs. A Viz Brick goes in the panel last clicked or
 * focused while Edit is on, if it's in the active tab, or else in the tab's first panel, and the
 * dagboard's menu also adds one in a new panel at the end of the tab. While the graph
 * shows, the new node goes in the middle of the graph in view, a Logic or Link Brick's as an Input
 * or Viz Brick's. It's the only + on the dagboard, and a double-click on the graph adds
 * there too. While the dagboard is empty, a callout beside it says what to add first.
 * What it floats over reaches the screen's bottom, where the notifications show: while it shows,
 * those at the bottom right stay above it, so that a note that stays until it's closed never
 * covers it.
 */
function CanvasAdd({
  on = 'dagboard',
  aboveMinimap = false,
}: {
  on?: 'dagboard' | 'graph';
  /** On the graph, whether its minimap shows, at the same corner */
  aboveMinimap?: boolean;
}) {
  // ** global state ** //
  const isLayoutMode = useIsLayoutMode();
  const isGraphInPlace = useIsGraphInPlace();
  const view = useDagboardView();
  const dashboardId = useDagboardContext((s) => s.dashboard.id);
  const activeTabId = useDagboardContext(
    (s) => s.activeTabId || s.dashboard.tabIds[0]!
  );
  const panelIds = useDagboardContext(
    (s) => s.tabsById[s.activeTabId || s.dashboard.tabIds[0]!]?.outputPanelIds
  );

  // ** local vars ** //
  // The graph shows, and whether the dagboard does too
  const graphShows = isGraphInPlace || view !== 'dagboard';
  const graphAlone = isGraphInPlace || view === 'graph';
  const shown = on === 'graph' ? graphAlone : isLayoutMode && !graphAlone;
  const callout = useFirstBrickCallout(shown);
  // From the bottom of what it floats over, in px
  const bottom = aboveMinimap ? ABOVE_MINIMAP : MARGIN;
  const calloutId = useId();

  // ** effects ** //
  // The notifications at the bottom right stay above the + while it shows
  useEffect(
    () => (shown ? cornerControl(clearance(bottom)) : undefined),
    [shown, bottom]
  );
  // The selected panel is Edit's: the next time Edit turns on, a Viz Brick goes in the first again
  useEffect(() => {
    if (!isLayoutMode) {
      selectPanel(dashboardId);
    }
  }, [isLayoutMode, dashboardId]);

  if (!shown) {
    return null;
  }
  return (
    <Box
      pos="absolute"
      right={MARGIN}
      // Above a phone's tip sheet while one shows, so neither covers the other's buttons
      bottom={`calc(${rem(bottom)} + var(${TIP_SHEET_HEIGHT}, 0px))`}
      className="display-none-during-browser-print"
      style={{ zIndex: 200 }}
    >
      <AddMenu
        variant="floating"
        tourId="dagboard-add-floating"
        placement={(kind) =>
          (kind === 'chart' && !graphAlone
            ? inSelectedPanel(dashboardId, panelIds ?? [])
            : undefined) ??
          (graphShows ? inGraphMiddle(dashboardId) : undefined)
        }
        newPanel={graphAlone ? undefined : () => ({ tabId: activeTabId })}
        describedBy={callout.open ? calloutId : undefined}
        onOpen={callout.open ? callout.close : undefined}
      />
      {callout.open && (
        <FirstBrickCallout textId={calloutId} onClose={callout.close} />
      )}
    </Box>
  );
}

export default memo(CanvasAdd);
