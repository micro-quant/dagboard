// The read-only graph's box, which our own graph view gives its handles.
import {
  memo,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Box, Group, Text, Tooltip } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  DAGBOARD_FUNCTION_ICON,
  INFO_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';

import { RUN_STATE_LABELS } from '../components/run/run-utils.ts';
import { useHasBrickCode } from '../hooks/useBrickCode.ts';
import useWidgetContextMenu from '../hooks/useWidgetContextMenu.tsx';
import { UNKNOWN_WIDGET_ICON } from '../widgets/UnknownWidget.tsx';
import { useWidgetRegistry } from '../widgets/widgetRegistry.ts';
import { BoxHead, CodeMark } from './BoxHead.tsx';
import {
  boxKindOf,
  boxText,
  KIND_LABELS,
  kindColor,
  kindTint,
} from './box-kind.ts';
import { Slots, slotHandles } from './BoxSlots.tsx';
import { BoxTooltip } from './BoxTooltip.tsx';
import type { BoxData } from './graph-model.ts';
import { LINKED_OUTLINE, useIsLinked } from './linked-selection.ts';
import { BOX_HEAD, runtimeBoxSize } from './runtime-box.ts';
import { runStateBorder } from './run-state-style.ts';
import { useIsShownSelected } from './show-in-graph.ts';
import { ShownPulse } from './ShownPulse.tsx';

const BOX_RADIUS = 10;
/** A compact box's corners, the same for every kind, since its colour tells the kinds apart */
const CHIP_RADIUS = 8;

/** A box's handle: a gray dot on its edge, which the wires meet */
export const handleStyle: CSSProperties = {
  width: 8,
  height: 8,
  minWidth: 0,
  minHeight: 0,
  background: 'var(--mantine-color-gray-5)',
  border: 'none',
};

/** Where a box's handle goes: on its left for an input, or its right for an output */
export interface HandlePlace {
  type: 'target' | 'source';
  /** The slot's name, in the full view; compact, one handle on each side has none */
  slot?: string;
  /** Its middle, from the box's top: level with its slot's row, or compact, the box's middle */
  top: number;
}

interface RuntimeBoxProps
  extends Omit<ComponentPropsWithoutRef<'div'>, 'children'> {
  data: BoxData;
  /** Draws a handle */
  handle: (place: HandlePlace) => ReactNode;
  /** The editor's controls at the end of the full view's head, such as its edit button */
  controls?: ReactNode;
}

/**
 * A box of the read-only graph, on our own view, in its kind's colour and bordered by its state in
 * the last run, in both views, so that a kind looks the same in each. Compact, a block with its
 * kind's icon and its name, without the node's number or the line under it, with one handle on
 * each side that has slots, and its name, its line and any note in its tooltip. In the full view,
 * as dagboard.ai's canvas draws it: a box with its kind's icon, its name and a line under it, then
 * its slots, inputs on the left and outputs on the right, each with its handle, with a dot while it
 * runs, and an input as a pill. A brick's box has its language's badge, such as R's, where the app
 * runs more than one, and compact, in its tooltip, and its accessible description names it.
 * It's the size `runtimeBoxSize` gives, which the layout places. The graph draws its handles, where
 * `handle` says, and the rest of `props` goes on its box. The editor's box is this one, in the full
 * view, with its `controls` in the head and handles that connect, so that the graph looks the same
 * in view and edit mode.
 */
function RuntimeBox({ data, handle, controls, ...props }: RuntimeBoxProps) {
  // ** global state ** //
  const widgets = useWidgetRegistry();
  const openWidgetContextMenu = useWidgetContextMenu({
    node: data.node,
    nodeId: data.nodeId,
  });
  // Its panel is selected in the split's dagboard, or it is
  const linked = useIsLinked(data.nodeId);
  // Or the error banner's Show in graph selected it
  const shown = useIsShownSelected(data.nodeId);
  const hasBrickCode = useHasBrickCode();

  // ** local vars ** //
  const { node, nodeType, compact, highlight, runState, language } = data;
  const size = runtimeBoxSize(node, compact);
  const boxKind = boxKindOf(data);
  const kind = KIND_LABELS[boxKind];
  const icon =
    node.type === 'function'
      ? DAGBOARD_FUNCTION_ICON
      : (widgets.get(
          node.type === 'inpWidget' ? 'input' : 'visualization',
          node.subType
        )?.config.icon ?? UNKNOWN_WIDGET_ICON);
  const { name, line } = boxText(data);
  const state = runState ? RUN_STATE_LABELS[runState] : undefined;
  const isInput = nodeType === 'inputWidget';
  const code = hasBrickCode(node);
  // A compute error's colour wins over the state's
  const border = highlight?.color
    ? `1.5px solid var(--mantine-color-${highlight.color}-6)`
    : runStateBorder(runState);
  // The kind's colour, and the state on the border alone
  const tint = kindTint(boxKind);
  const mark = highlight && (
    <Tooltip multiline label={highlight.msg} withArrow maw={400}>
      <CustomIcon
        icon={highlight.icon || INFO_ICON}
        color={
          highlight.color
            ? `var(--mantine-color-${highlight.color}-6)`
            : highlight.iconColor
        }
        size="sm"
        style={{ pointerEvents: 'all', flexShrink: 0 }}
      />
    </Tooltip>
  );
  const dimmed = runState === 'queued' || runState === 'cancelled';

  const box = (
    <Box
      data-tour="graph-node"
      data-kind={nodeType}
      data-run-state={runState}
      data-linked={linked || undefined}
      data-shown={shown || undefined}
      aria-label={[name, kind, state].filter(Boolean).join(', ')}
      aria-description={
        [language && `in ${language}`, code && t('Shows its code and its run')]
          .filter(Boolean)
          .join(', ') || undefined
      }
      title={
        compact
          ? undefined
          : [name, line, state].filter(Boolean).join(' · ') +
            (code ? `\n${t('Click to see its code')}` : '')
      }
      onContextMenu={openWidgetContextMenu()}
      {...props}
      style={{
        position: 'relative',
        boxSizing: 'border-box',
        width: size.width,
        height: size.height,
        border,
        borderRadius: compact
          ? CHIP_RADIUS
          : isInput
            ? BOX_HEAD / 2
            : BOX_RADIUS,
        backgroundColor: 'var(--mantine-color-body)',
        backgroundImage: `linear-gradient(${tint}, ${tint})`,
        ...((linked || shown) && LINKED_OUTLINE),
        ...props.style,
      }}
    >
      <ShownPulse nodeId={data.nodeId} />
      {compact ? (
        <Group wrap="nowrap" h="100%" px={10} gap={6}>
          {/* Its kind's icon, as the full view's head has it */}
          <CustomIcon
            icon={icon}
            size="xs"
            color={kindColor(boxKind)}
            style={{ flexShrink: 0 }}
          />
          <Text
            ff="monospace"
            fz={12.5}
            lh={1}
            truncate="end"
            style={{ flex: '1 1 auto', minWidth: 0 }}
          >
            {name}
          </Text>
          {code && <CodeMark compact />}
        </Group>
      ) : (
        <BoxHead
          icon={icon}
          boxKind={boxKind}
          running={runState === 'running'}
          name={name}
          line={line}
          dimmed={dimmed}
          isInput={isInput}
          language={language}
          mark={mark}
          controls={controls}
          code={code}
        />
      )}
      {compact ? (
        <>
          {node.inputs.length > 0 &&
            handle({ type: 'target', top: size.height / 2 })}
          {node.outputs.length > 0 &&
            handle({ type: 'source', top: size.height / 2 })}
        </>
      ) : (
        <>
          <Slots inputs={node.inputs} outputs={node.outputs} />
          {slotHandles(node, handle)}
        </>
      )}
    </Box>
  );
  // Compact, its name, its line and its mark's message show on hover
  return compact ? (
    <Tooltip
      label={
        <BoxTooltip
          name={name}
          line={language ? `${line} · ${language}` : line}
          note={highlight?.msg}
          hint={code ? t('Click to see its code') : undefined}
        />
      }
      multiline
      maw={320}
      openDelay={300}
      withArrow
    >
      {box}
    </Tooltip>
  ) : (
    box
  );
}

export default memo(RuntimeBox);
