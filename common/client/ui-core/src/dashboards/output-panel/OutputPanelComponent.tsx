import { t } from '@microquant/model/core/i18n/locale';
import { memo, useId, useState } from 'react';
import { Box, Card, Center, Collapse, Divider, Group, Text } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import type {
  InputWidgetNode,
  VizWidgetNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { useSearch } from '@tanstack/react-router';
import clsx from 'clsx';

import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import { getIsMobile } from '../../core/utils/getIsMobile.ts';
import EmptyDagboard, {
  useIsEmptyDagboard,
} from '../components/EmptyDagboard.tsx';
import { useReportPage } from '../components/print-mode/hooks/useReportPage.ts';
import { selectPanel } from '../edit-mode/placement.ts';
import { useIsLayoutMode } from '../edit-mode/useIsLayoutMode.ts';
import type { Size } from '../gridstack/gridsize-util.ts';
import {
  ReactGridstack,
  type GridItemProps,
} from '../gridstack/ReactGridstack.tsx';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import InputWidget from '../widgets/inputs/InputWidget.tsx';
import { useInputWidgetDrop } from '../widgets/inputs/input-widget-drag.ts';
import VisualizationWidget from '../widgets/visualizations/VisualizationWidget.tsx';
import { DROP_TARGET } from '../drop-target.ts';
import BackgroundDots, { useDotsFill } from './BackgroundDots.tsx';
import {
  gridLayouts,
  pageBreakPositions,
  widgetLayoutChanges,
} from './panel-layout.ts';
import { PanelHeader } from './PanelHeader.tsx';
import { useReportPanelHeight } from './useReportPanelHeight.ts';

/** What an empty panel shows while Edit is on, where its + was */
export const emptyPanelHint = () => t('Add a Viz Brick with the + Add button at the bottom right');

// CSS pixels in an inch
const PIXELS_PER_INCH = 96;

const panelInputsPadding = {
  paddingBottom: '14px',
  paddingTop: '4px',
  paddingLeft: '12px',
  paddingRight: '12px',
};

interface OutputPanelProps {
  outputPanelId: string;
  className?: string;
  index: number;
  tabIndex: number;
}

/**
 * A panel of a dagboard's tab: its title, its input widgets, and its Viz Bricks on a grid, which
 * Edit lets the user arrange. In a report, it's as wide as the page and as tall as the pages it
 * takes, with its page breaks marked.
 */
function OutputPanel({
  outputPanelId,
  className,
  index,
  tabIndex,
}: OutputPanelProps) {
  const { layout } = useSearch({
    strict: false,
  }) as { layout: Size | undefined };
  const dashboardInPrintMode = layout === 'report';

  const putInputWidgetOnEnd = useDagboardContext((s) => s.putInputWidgetOnEnd);
  const outputPanelValue = useDagboardContext(
    (s) => s.outputPanelsById[outputPanelId]!
  );
  const { vizWidgetIds, inputWidgetIds } = outputPanelValue;
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const dashboardId = useDagboardContext((s) => s.dashboard.id);
  const page = useReportPage();
  const layoutMode = useIsLayoutMode();
  const [opened, setOpened] = useState<boolean>(true);
  // How its chevron and ⋯ menu name it, and what the chevron opens and closes
  const panelName =
    outputPanelValue.title || t('panel {number}', { number: index + 1 });
  const panelContentId = useId();
  const isLayoutMode = isRootDagboard && layoutMode;
  const { over, handlers: dropHandlers } = useInputWidgetDrop(isLayoutMode, (widgetId) =>
    putInputWidgetOnEnd(widgetId, { level: 'output-panel', outputPanelId })
  );
  const cardProps = isLayoutMode
    ? { shadow: 'sm', radius: 'md', withBorder: true }
    : {};
  // One card a widget, as dagboard.ai's canvas draws them: out of layout mode, the panel is
  // no box of its own, only its title, on the left, above its widgets
  const { dagboardCards = false } = useShellSlotsIfAny();
  const isBare = dagboardCards && !isLayoutMode && !dashboardInPrintMode;
  // A dagboard with nothing in it says what to do first, in its first panel, beside the toolbar
  const isEmpty = useIsEmptyDagboard(tabIndex) && index === 0;
  const showsHeader =
    (outputPanelValue.collapsible || outputPanelValue.title || isLayoutMode) &&
    !dashboardInPrintMode;

  // A report's panel takes the page's width between its margins, and a page's height above its footer
  const forcedPanelWidth = page.contentWidth;
  const { ref: contentRef, height: contentHeight } = useElementSize();
  const pageHeight = page.contentHeight * PIXELS_PER_INCH;
  const constrainedHeight = useReportPanelHeight(contentHeight, pageHeight);

  // While Edit is on, the panel clicked or focused last is where the +'s Viz Brick goes
  const selectThisPanel = isLayoutMode
    ? () => selectPanel(dashboardId, outputPanelId)
    : undefined;

  return (
    <Card
      data-print-selector={
        index === 0 && tabIndex === 0 ? undefined : 'dashboard-output-panel'
      }
      withBorder={dashboardInPrintMode || isBare ? false : true}
      mx={dashboardInPrintMode ? 'auto' : undefined}
      px={getIsMobile() || dashboardInPrintMode || isBare ? '0px' : '9.4px'}
      py={getIsMobile() || dashboardInPrintMode ? '0px' : '4px'}
      data-tour={`output-panel-${index}`}
      style={{
        position: 'relative',
        backgroundColor: isBare ? 'transparent' : undefined,
        ...(over ? DROP_TARGET : undefined),
      }}
      sx={{
        width: dashboardInPrintMode ? `${forcedPanelWidth}in` : undefined,
        height: dashboardInPrintMode ? `${constrainedHeight}px` : undefined,
      }}
      className={clsx(
        className,
        'height-undefined-during-browser-print',
        'hide-border-during-browser-print'
      )}
      {...cardProps}
      id={`panel-${outputPanelId}`}
      onPointerDownCapture={selectThisPanel}
      onFocusCapture={selectThisPanel}
      {...dropHandlers}
    >
      <Box ref={contentRef} id="contentRef">
        {dashboardInPrintMode && (
          <ReportPageMarks
            breaks={pageBreakPositions(contentHeight, pageHeight)}
          />
        )}

        {showsHeader && (
          <PanelHeader
            outputPanelId={outputPanelId}
            outputPanel={outputPanelValue}
            index={index}
            panelName={panelName}
            panelContentId={panelContentId}
            opened={opened}
            onToggle={() => {
              setOpened((prev) => !prev);
            }}
            onSaved={() => setOpened(true)}
            isBare={isBare}
            isLayoutMode={isLayoutMode}
          />
        )}
        <Collapse expanded={opened} id={panelContentId}>
          <div>
            {inputWidgetIds.length > 0 && (
              <PanelInputs inputWidgetIds={inputWidgetIds} isBare={isBare} />
            )}
            {isEmpty && <EmptyDagboard />}
            <div
              style={{
                position: 'relative',
                paddingBottom: '0px',
              }}
            >
              {isLayoutMode && <BackgroundDots forcedSize={layout!} />}
              {/* An empty panel says where its widgets come from: the page's one + */}
              {isLayoutMode && !isEmpty && vizWidgetIds.length === 0 && (
                <EmptyPanelHint />
              )}
              <PanelGrid
                outputPanelId={outputPanelId}
                vizWidgetIds={vizWidgetIds}
                forcedSize={layout!}
                isLayoutMode={isLayoutMode}
              />
            </div>
          </div>
        </Collapse>
      </Box>
    </Card>
  );
}

/**
 * A report panel's border and page breaks, which show the user the pages while they set the
 * report up, and which the PDF leaves out. Screen readers skip them: the breaks are drawn over the
 * widgets where each page ends, but come before them all in the panel, so they'd be read out of
 * place.
 */
export function ReportPageMarks({ breaks }: { breaks: number[] }) {
  return (
    <>
      {/* the border, as an underlay, which the PDF's generator is told to leave out */}
      <Card
        data-html2canvas-ignore
        aria-hidden
        withBorder
        pos="absolute"
        style={{ inset: 0 }}
      />
      {breaks.map((position, i) => (
        <Divider
          data-html2canvas-ignore
          aria-hidden
          key={`page-break-${i}`}
          color="var(--mantine-color-error)"
          pos="absolute"
          w="100%"
          variant="dashed"
          style={{
            top: position,
            left: 0,
            right: 0,
            zIndex: 200,
          }}
          size="lg"
          label={t('Page Break')}
          styles={{
            label: {
              color: 'var(--mantine-color-error)',
              fontSize: '1rem',
            },
          }}
          className="display-none-during-browser-print"
        />
      ))}
    </>
  );
}

/** A panel's input widgets, above its grid: in a card of their own, beside a bare panel's widgets. */
function PanelInputs({
  inputWidgetIds,
  isBare,
}: {
  inputWidgetIds: number[];
  isBare: boolean;
}) {
  const nodesById = useDagboardContext((s) => s.nodesById);
  const inputs = (
    <Group>
      {inputWidgetIds.map((widgetId) => (
        <InputWidget
          key={widgetId}
          inputWidget={nodesById[widgetId] as InputWidgetNode}
          widgetId={widgetId}
        />
      ))}
    </Group>
  );

  return isBare ? (
    <Card
      className="display-none-during-browser-print"
      withBorder
      radius="lg"
      mx="12px"
      mb="xs"
      style={panelInputsPadding}
    >
      {inputs}
    </Card>
  ) : (
    <div className="display-none-during-browser-print" style={panelInputsPadding}>
      {inputs}
    </div>
  );
}

/** What an empty panel shows while Edit is on, over its dots. */
function EmptyPanelHint() {
  const dotsFill = useDotsFill();
  return (
    <Center
      pos="absolute"
      inset={0}
      className="display-none-during-browser-print"
      style={{ zIndex: 1, pointerEvents: 'none' }}
    >
      {/* On the panel's own fill, so that no dot crosses it */}
      <Text
        size="sm"
        c="dimmed"
        bg={dotsFill}
        px="sm"
        py={6}
        data-tour="dagboard-panel-hint"
      >
        {emptyPanelHint()}
      </Text>
    </Center>
  );
}

/** A panel's Viz Bricks on its grid, which saves where Edit moves or resizes them. */
function PanelGrid({
  outputPanelId,
  vizWidgetIds,
  forcedSize,
  isLayoutMode,
}: {
  outputPanelId: string;
  vizWidgetIds: number[];
  forcedSize: Size;
  isLayoutMode: boolean;
}) {
  const nodesById = useDagboardContext((s) => s.nodesById);
  const updateVizWidget = useDagboardContext((s) => s.updateVizWidget);
  const moveVizWidgetPanel = useDagboardContext((s) => s.moveVizWidgetPanel);
  const layoutsOf = (nodeId: number) =>
    (nodesById[nodeId] as VizWidgetNode).layouts;

  const saveLayouts = (size: Size, items: GridItemProps[]) => {
    for (const change of widgetLayoutChanges(size, items, vizWidgetIds, layoutsOf)) {
      if (change.movedIn) {
        moveVizWidgetPanel(change.nodeId, outputPanelId);
      }
      updateVizWidget(change.nodeId, { layouts: change.layouts });
    }
  };

  return (
    <ReactGridstack
      key={outputPanelId}
      id={outputPanelId}
      forcedSize={forcedSize}
      disableDrag={!isLayoutMode}
      disableResize={!isLayoutMode}
      gridBottomPadding={isLayoutMode ? 94 : 0}
      items={vizWidgetIds.map((vizWidgetId) => ({
        gridId: outputPanelId,
        layout: gridLayouts(layoutsOf(vizWidgetId)),
        id: `${vizWidgetId}`,
        children: <VisualizationWidget vizWidgetId={vizWidgetId} />,
      }))}
      updateNodes={saveLayouts}
    />
  );
}

export default memo(OutputPanel);
