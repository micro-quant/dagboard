import React, { useCallback, useId, useMemo } from 'react';
import {
  Box,
  Card,
  Indicator,
  LoadingOverlay,
  Overlay,
  Stack,
  Title,
} from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import clsx from 'clsx';
import type { VizWidgetNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { errorCodeToErrorColor } from '@microquant/model/dashboards/utils/converters/error-converter';
import { useInReport } from '@microquant/widgets/shared/report-layout.ts';
import { ViewStateKeyProvider } from '@microquant/widgets/shared/view-state.ts';
import { WidgetTitleIdProvider } from '@microquant/widgets/shared/widget-title.ts';

import { useShellSlotsIfAny } from '../../../core/layouts/main-layout/ShellSlots.tsx';
import { NotUpdatedMark } from '../../components/run/NotUpdatedMark.tsx';
import { RunningMark } from '../../components/run/RunningMark.tsx';
import { useIsLayoutMode } from '../../edit-mode/useIsLayoutMode.ts';
import {
  LINKED_OUTLINE,
  useLinkedPanel,
} from '../../graph/linked-selection.ts';
import useWidgetContextMenu from '../../hooks/useWidgetContextMenu.tsx';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { NodeActions, REVEAL_NODE_ACTIONS } from '../NodeActions.tsx';
import { WidgetComponent } from '../WidgetComponent.tsx';
import { VizCardTitle } from './VizCardTitle.tsx';

const useStyles = createStyles((theme) => ({
  content: {
    overflow: 'hidden !important',
    width: '100%',
    height: '100%',
  },
  // In edit mode, a widget lifts with a ring in its border's blue on hover or keyboard focus
  editable: {
    transition: 'box-shadow 150ms ease',
    '&:hover, &:focus-within': {
      boxShadow: `0 0 0 1px var(--mantine-color-blue-6), ${theme.shadows.md}`,
    },
    ...REVEAL_NODE_ACTIONS,
  },
  contextMenuRoot: {
    borderRadius: theme.radius.md,
  },
  contextMenuItem: {
    padding: theme.spacing.xs,
    '&:hover': {
      backgroundColor: 'var(--mantine-color-default-hover)',
    },
  },
}));

interface VisualizationWidgetProps {
  vizWidgetId: number;
}

function VisualizationWidget({ vizWidgetId }: VisualizationWidgetProps) {
  // state
  const { classes } = useStyles();
  const layoutMode = useIsLayoutMode();
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const vizWidget = useDagboardContext(
    (s) => s.nodesById[vizWidgetId]! as VizWidgetNode
  );
  const openWidgetContextMenu = useWidgetContextMenu({
    node: vizWidget,
    nodeId: vizWidgetId,
  });
  const values = useDagboardContext((s) => s.valuesByNodeId[vizWidgetId]);
  const isWidgetLoading = useDagboardContext(
    (s) => s.nodeLoadingStates[vizWidgetId] == 'loading'
  );
  const outputValues = useDagboardContext(
    (s) => s.widgetValuesById[vizWidgetId]
  );
  const updateInputWidgetValues = useDagboardContext(
    (s) => s.updateInputWidgetValue
  );
  // One card a widget, as dagboard.ai's canvas draws them
  const { dagboardCards = false } = useShellSlotsIfAny();
  // Linked with its node in the split's graph
  const { ref, linked, onClickCapture } = useLinkedPanel<HTMLDivElement>(
    vizWidgetId,
    isRootDagboard
  );
  // A report shows the whole title, on as many lines as it takes, which its PDF has as text
  const inReport = useInReport();
  // The same values until they change, so that the widget doesn't draw again as its node's run
  // state does
  const widgetValues = useMemo(
    () => [...(values?.values || []), ...(outputValues || [])],
    [values, outputValues]
  );
  const onWidgetUpdate = useCallback(
    (updatedValue: NamedVariable[]) => {
      // this is for when output widgets are being used as input widgets
      // for example: when selecting a cell in a table for a table widget
      updateInputWidgetValues(vizWidgetId, updatedValue);
    },
    [updateInputWidgetValues, vizWidgetId]
  );

  // The title's id, which names the widget's table, while it has a title
  const titleId = useId();
  const labelledBy = vizWidget.label ? titleId : undefined;

  // local vars
  const isLayoutMode = isRootDagboard && layoutMode;
  const errorColor = errorCodeToErrorColor(values?.error?.code);

  return (
    <Indicator
      label={vizWidgetId}
      disabled={!isLayoutMode}
      h="100%"
      w="100%"
      inline
      size={16}
      zIndex={200}
    >
      <Card
        ref={ref}
        data-tour={`viz-widget-${vizWidget.subType}-${vizWidgetId}`}
        data-linked={linked || undefined}
        shadow={dagboardCards ? undefined : 'sm'}
        radius={dagboardCards ? 'lg' : 'md'}
        style={{
          zIndex: 199,
          borderColor: errorColor
            ? errorColor
            : isLayoutMode
              ? 'var(--mantine-color-blue-6)'
              : undefined,
          // Inside its border, which the grid's cell would cut outside it
          ...(linked && { ...LINKED_OUTLINE, outlineOffset: -2 }),
        }}
        className={clsx(classes.content, isLayoutMode && classes.editable)}
        withBorder
        onContextMenu={openWidgetContextMenu()}
        onClickCapture={onClickCapture}
      >
        {/* Its pencil and its ⋯ */}
        {isLayoutMode && (
          <NodeActions
            node={vizWidget}
            nodeId={vizWidgetId}
            style={{ position: 'absolute', right: '4px', top: '4px' }}
          />
        )}
        <Stack h="100%" gap={0} style={{ position: 'relative' }}>
          {vizWidget.label &&
            (dagboardCards ? (
              <VizCardTitle
                label={vizWidget.label}
                id={titleId}
                clamped={!inReport}
              />
            ) : (
              <Title
                id={titleId}
                order={4}
                ta="center"
                style={{ flex: '0 1 auto' }}
                pb="sm"
              >
                {vizWidget.label}
              </Title>
            ))}
          <Box style={{ height: '100%', overflow: 'hidden' }}>
            {/* The widget keeps what its viewer changes in it by its node's id */}
            <ViewStateKeyProvider value={String(vizWidgetId)}>
              <WidgetTitleIdProvider value={labelledBy}>
                <WidgetComponent
                  key={vizWidgetId}
                  widget={vizWidget}
                  nodeId={vizWidgetId}
                  error={values?.error}
                  values={widgetValues}
                  onWidgetUpdate={onWidgetUpdate}
                />
              </WidgetTitleIdProvider>
            </ViewStateKeyProvider>
          </Box>
        </Stack>
        {isLayoutMode && (
          <Overlay h="98%" w="98%" color="#000" opacity={0} zIndex={199} />
        )}
        <NotUpdatedMark nodeId={vizWidgetId} />
        {dagboardCards && !isLayoutMode && <RunningMark nodeId={vizWidgetId} />}
        <LoadingOverlay visible={isWidgetLoading} />
      </Card>
    </Indicator>
  );
}

export default React.memo(VisualizationWidget);
