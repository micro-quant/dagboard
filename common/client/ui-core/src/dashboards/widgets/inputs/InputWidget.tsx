import { t } from '@microquant/model/core/i18n/locale';
import { useMemo } from 'react';
import {
  alpha,
  Badge,
  Box,
  Group,
  Indicator,
  Loader,
  Overlay,
  rem,
  Text,
  Tooltip,
} from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import type { InputWidgetNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import { CustomFloatingTooltip } from '@microquant/ui-kit/core/custom/CustomTooltip.tsx';
import clsx from 'clsx';
import { merge } from 'lodash-es';

import { NotUpdatedMark } from '../../components/run/NotUpdatedMark.tsx';
import { useIsWidgetRequired } from '../../edit-mode/node/hooks/useIsWidgetRequired.ts';
import { useIsLayoutMode } from '../../edit-mode/useIsLayoutMode.ts';
import {
  LINKED_OUTLINE,
  useLinkedPanel,
} from '../../graph/linked-selection.ts';
import useWidgetContextMenu from '../../hooks/useWidgetContextMenu.tsx';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { liveInputValues } from '../../providers/DagboardProvider/utils/live-inputs.ts';
import { NodeActions, REVEAL_NODE_ACTIONS } from '../NodeActions.tsx';
import { WidgetComponent } from '../WidgetComponent.tsx';
import { startInputWidgetDrag, useInputWidgetDrop } from './input-widget-drag.ts';

const useStyles = createStyles((theme, _, u) => ({
  inputWidget: {
    minWidth: '168px',
    position: 'relative',
    // The label's box hugs its text, as the input's border does, so the linked ring is as far from
    // the label's top as from the input's other sides. It keeps its height with no text.
    '& .mantine-InputWrapper-label': {
      display: 'block',
      lineHeight: 1.2,
      minHeight: '1.2em',
      marginBottom: rem(4),
    },
  },
  errorWidget: {
    ' .mantine-Input-input, .mantine-Switch-track': {
      borderColor: `${theme.colors.red[6]} !important`,
    },
  },
  // In edit mode, an input gets a ring in its border's orange on hover or keyboard focus
  draggable: {
    cursor: 'grab',
    borderRadius: 'var(--mantine-radius-sm)',
    outline: '1px solid transparent',
    outlineOffset: 4,
    transition: 'outline-color 150ms ease',
    '&:hover, &:focus-within': {
      outlineColor: alpha(theme.colors.orange[6], 0.6),
    },
    ...REVEAL_NODE_ACTIONS,
  },
  // The drop indicator is a shadow beside the input, which takes no room, so the input sits where
  // it does in view mode and the linked ring is as far from it on the left as on the right
  dragOver: {
    [u.dark]: {
      boxShadow: `-4px 0 0 ${theme.colors.dark[4]}`,
    },
    [u.light]: {
      boxShadow: `-4px 0 0 ${theme.colors.gray[3]}`,
    },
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

interface InputWidgetProps {
  widgetId: number;
  inputWidget: InputWidgetNode;
}

export default function InputWidget({
  widgetId,
  inputWidget,
}: InputWidgetProps) {
  // state
  const openWidgetContextMenu = useWidgetContextMenu({
    node: inputWidget,
    nodeId: widgetId,
  });
  const { classes } = useStyles();
  const layoutMode = useIsLayoutMode();
  // Its own entries, not the whole maps, which every brick's results change
  const widgetValues = useDagboardContext((s) => s.widgetValuesById[widgetId]);
  const nodeValues = useDagboardContext((s) => s.valuesByNodeId[widgetId]);
  const isRequiredWidget = useIsWidgetRequired(widgetId);
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const locked = useDagboardContext((s) => s.locked);
  const isWidgetLoading = useDagboardContext(
    (s) => s.nodeLoadingStates[widgetId] == 'loading'
  );
  const putInputWidgetBefore = useDagboardContext(
    (s) => s.putInputWidgetBefore
  );
  const updateInputWidgetValue = useDagboardContext(
    (s) => s.updateInputWidgetValue
  );
  // An input that the dagboard's live sources feed takes their values while it's live, so the
  // viewer can't change it then, and it says so
  const fedLive = useDagboardContext(
    (s) => s.live?.state === 'live' && s.live.nodes.includes(widgetId)
  );
  // The values its sources pushed, which it shows in place of the viewer's while it's fed live
  const liveValues = useDagboardContext((s) => liveInputValues(s, widgetId));
  // Linked with its node in the split's graph
  const { ref, linked, onClickCapture } = useLinkedPanel<HTMLDivElement>(
    widgetId,
    isRootDagboard
  );

  // local vars
  const isLayoutMode = isRootDagboard && layoutMode;
  // A widget dropped on this one goes before it
  const { over, handlers: dropHandlers } = useInputWidgetDrop(isLayoutMode, (draggedId) => {
    if (draggedId != widgetId) putInputWidgetBefore(draggedId, widgetId);
  });
  const values = useMemo(
    () => [...(liveValues || widgetValues || []), ...(nodeValues?.values || [])],
    [liveValues, widgetValues, nodeValues]
  );
  return (
    <Box
      ref={ref}
      maw={rem(500)}
      onContextMenu={openWidgetContextMenu()}
      onClickCapture={onClickCapture}
      data-linked={linked || undefined}
      // A little further out than a node's ring, clear of the label's text
      style={
        linked
          ? {
              ...LINKED_OUTLINE,
              outlineOffset: 4,
              borderRadius: 'var(--mantine-radius-sm)',
            }
          : undefined
      }
      sx={() => {
        if (isLayoutMode) {
          return {
            '& .mantine-Input-input': {
              borderColor: 'var(--mantine-color-orange-6) !important',
            },
            '& .mantine-Switch-track': {
              border: `1px solid ${alpha(
                'var(--mantine-color-orange-6)',
                0.7
              )}`,
            },
          };
        } else {
          return {};
        }
      }}
      data-tour={`input-widget-wrapper-${widgetId}`}
      key={widgetId}
      className={clsx(
        classes.inputWidget,
        isLayoutMode ? classes.draggable : undefined,
        over ? classes.dragOver : undefined,
        nodeValues?.error == undefined
          ? undefined
          : classes.errorWidget
      )}
      draggable={isLayoutMode}
      {...dropHandlers}
      onDragStart={(ev) => {
        if (isLayoutMode) startInputWidgetDrag(ev, widgetId);
      }}
    >
      <CustomFloatingTooltip
        label={
          isWidgetLoading ? (
            <Group>
              <Loader size="sm" />
              <Text size="sm">{t('Computing...')}</Text>
            </Group>
          ) : undefined
        }
      >
        <Indicator
          disabled={!isLayoutMode}
          label={widgetId}
          size={16}
          w="100%"
          position="top-end"
          offset={16}
          styles={{
            indicator: { transform: 'translate(25px, 0px)' },
          }}
        >
          <WidgetComponent
            // default all input widget labels to empty string to consume a consistent vertical space
            widget={
              inputWidget.label
                ? inputWidget
                : merge({}, inputWidget, { label: ' ' })
            }
            disabled={isLayoutMode || isWidgetLoading || locked || fedLive}
            required={isRequiredWidget}
            error={nodeValues?.error}
            values={values}
            onWidgetUpdate={(updatedValue) => {
              updateInputWidgetValue(widgetId, updatedValue);
            }}
          />
        </Indicator>
      </CustomFloatingTooltip>
      {/* an input with no arc into it has the user's values, which a run doesn't update */}
      {inputWidget.inputs.length > 0 && (
        <NotUpdatedMark nodeId={widgetId} corner="right" />
      )}
      {fedLive && (
        <Tooltip
          label={t('This input follows live data while the dagboard is live.')}
          withinPortal
          multiline
          maw={300}
        >
          <Badge
            size="xs"
            variant="light"
            color="green"
            pos="absolute"
            top={0}
            right={0}
            data-live-input
          >
            {t('Live')}
          </Badge>
        </Tooltip>
      )}
      {/* Its pencil and its ⋯, over the input's end */}
      {isLayoutMode && (
        <NodeActions
          node={inputWidget}
          nodeId={widgetId}
          style={{
            position: 'absolute',
            top: '50%',
            right: '2px',
            transform: 'translateY(-1px)',
          }}
        />
      )}
      {isLayoutMode && (
        <Overlay h="100%" w="100%" color="#000" opacity={0} zIndex={199} />
      )}
    </Box>
  );
}
