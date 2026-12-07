import { Box, ScrollArea } from '@mantine/core';
import { default as scrollAreaClasses } from '@microquant/ui-kit/core/common/resizable-panels/Panel.module.css';
import { ReportLayoutProvider } from '@microquant/widgets/shared/report-layout.ts';
import { useSearch } from '@tanstack/react-router';

import { useWide } from '../../core/layouts/main-layout/drawers/drawer-store.ts';
import { getIsMobile } from '../../core/utils/getIsMobile.ts';
import { CANVAS_ADD_CLEARANCE } from '../edit-mode/CanvasAdd.tsx';
import { useIsLayoutMode } from '../edit-mode/useIsLayoutMode.ts';
import type { Size } from '../gridstack/gridsize-util.ts';
import useDashboardContextMenu from '../hooks/useDashboardContextMenu.tsx';
import InputPanelComponent from '../input-panel/InputPanelComponent.tsx';
import MobileInputsDrawer from '../input-panel/MobileInputsDrawer.tsx';
import { useIsInputPanelShown } from '../input-panel/useIsInputPanelShown.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import TabsComponent from '../tab/TabsComponent.tsx';
import { useIsToolbarRendered } from '../toolbar/useIsToolbarRendered.ts';
import DashboardComputeFlag from './DashboardComputeFlag.tsx';
import { useWidth } from '../toolbar/bar/useWidth.ts';
import DashboardErrorWarning, { VIEW_WIDTH } from './DashboardErrorWarning.tsx';
import FunctionRefresher from './FunctionRefresher.tsx';
import FunctionValidator from './FunctionValidator.tsx';
import { SCROLLBAR_BLEED } from './layouts/RootDashboardResizableLayout.tsx';
import { useScreenPrintRequest } from './print-mode/hooks/useScreenPrint.ts';
import { ReportControls } from './print-mode/ReportControls.tsx';
import {
  PageSetupPrint,
  ReportPrint,
  ReportPrintFrame,
} from './print-mode/ReportPrint.tsx';
import { ScreenPrint } from './print-mode/ScreenPrint.tsx';
import InspectPanel from './run/InspectPanel.tsx';
import RunIndicator from './run/RunIndicator.tsx';

const Dashboard = () => {
  // ** global state ** //
  const openDashboardContextMenu = useDashboardContextMenu();
  const { layout } = useSearch({
    strict: false,
  }) as { layout: Size | undefined };
  const dashboardInPrintMode = layout === 'report';
  const isInputPanelShown = useIsInputPanelShown();
  const isToolbarRendered = useIsToolbarRendered();
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const isLayoutMode = useIsLayoutMode();
  // A PDF of the layout on screen, which the report's own print replaces
  const screenPrintRequest = useScreenPrintRequest();
  const screenPrint = dashboardInPrintMode ? null : screenPrintRequest;

  // ** local state ** //

  // ** local vars ** //
  // A phone's inputs are in a drawer, which the header opens. A wide screen hides the header, so a
  // phone in landscape or a tablet shows them in the panel, as a desktop does
  const wide = useWide();
  const inputsInDrawer = getIsMobile() && !wide;
  // the toolbar holds the run indicator when it's on the page, which a phone's read-only dagboard
  // has none of, or else the input panel, by Refresh, when the dagboard shows one
  const showsOwnRunIndicator =
    !dashboardInPrintMode &&
    !isToolbarRendered &&
    (inputsInDrawer || !isInputPanelShown);
  // The root dagboard scrolls over the gutter to its right, which its padding makes up for, so the
  // scrollbar sits at the page's edge and the grid keeps its width
  const bleed = isRootDagboard ? `var(${SCROLLBAR_BLEED}, 0px)` : '0px';
  // While Edit is on, the + floats over the root dagboard's bottom right: what Tab scrolls into view
  // stops above it
  const scrollPaddingBottom =
    isRootDagboard && isLayoutMode ? CANVAS_ADD_CLEARANCE : undefined;

  // The view's width, which a report's page can be wider than: the banner above the page keeps it
  const [viewportRef, viewWidth] = useWidth();

  // ** handlers ** //
  return (
    <ScrollArea
      viewportRef={viewportRef}
      h="100%"
      mr={`calc(-1 * ${bleed})`}
      className={`${scrollAreaClasses.scrollareaViewport} report-print-reset`}
      scrollbarSize={12}
      styles={{
        viewport: {
          paddingLeft: '12px',
          paddingRight: `calc(12px + ${bleed})`,
          paddingTop: 'var(--mantine-spacing-md)',
          paddingBottom: 'var(--mantine-spacing-md)',
          scrollPaddingBottom,
        },
        // A report's page keeps its paper's width, which a phone's screen or a narrow window is
        // narrower than: the scroll area's content then grows to the page's width, so it scrolls
        // sideways to the page's right edge, and to the padding beyond it
        content: dashboardInPrintMode ? { minWidth: 'min-content' } : {},
        thumb: {
          //zIndex above widgets
          zIndex: 199,
        },
      }}
    >
      <Box
        id="dashboard-root"
        style={{
          position: 'relative',
          width: '100%',
          overflow: 'hidden',
          // Its own stacking context, so that what stacks inside it, such as a widget's number, its
          // actions and the grid's resize handles in edit mode, stays under what the page puts
          // over the dagboard, such as the Bricks tab at the page's edge
          isolation: 'isolate',
        }}
        __vars={{
          [VIEW_WIDTH]:
            dashboardInPrintMode && viewWidth > 0 ? `${viewWidth}px` : undefined,
        }}
        onContextMenu={openDashboardContextMenu()}
      >
        <ReportControls />
        <DashboardErrorWarning />
        {showsOwnRunIndicator && <RunIndicator standalone />}
        {inputsInDrawer ? (
          <MobileInputsDrawer />
        ) : dashboardInPrintMode ? null : (
          <InputPanelComponent />
        )}
        {/* The report's Page Setup header, before the content it heads, where a tagged PDF
            reads it */}
        {dashboardInPrintMode && <PageSetupPrint part="header" />}
        {/* A report's widgets know it, as do those of a PDF of the layout on screen, and both
            print with their footer on every page */}
        <ReportLayoutProvider value={dashboardInPrintMode || !!screenPrint}>
          <ReportPrintFrame root={isRootDagboard}>
            <TabsComponent />
          </ReportPrintFrame>
        </ReportLayoutProvider>
        {dashboardInPrintMode && <ReportPrint />}
        {screenPrint && isRootDagboard && <ScreenPrint request={screenPrint} />}
        <FunctionValidator />
        <FunctionRefresher />
        <DashboardComputeFlag />
        <InspectPanel />
      </Box>
    </ScrollArea>
  );
};
export default Dashboard;
