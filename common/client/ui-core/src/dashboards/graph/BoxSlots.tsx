// A graph box's slots in the full view: their rows under its head, and the handles level with them.
import { t } from '@microquant/model/core/i18n/locale';
import { Fragment, type ReactNode } from 'react';
import { Box, Text } from '@mantine/core';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { HandlePlace } from './RuntimeBox.tsx';
import { BOX_HEAD, SLOT_ROW, slotRowMiddle, SLOTS_PAD } from './runtime-box.ts';

/** The full view's slots, under the head: a row each, inputs on the left and outputs on the right */
export function Slots({
  inputs,
  outputs,
}: {
  inputs: NamedVariable[];
  outputs: NamedVariable[];
}) {
  if (inputs.length === 0 && outputs.length === 0) {
    return null;
  }
  return (
    <Box
      style={{
        position: 'absolute',
        top: BOX_HEAD,
        left: 0,
        right: 0,
        padding: `${SLOTS_PAD}px 12px`,
        display: 'flex',
        justifyContent: 'space-between',
        gap: 8,
        borderTop: '1px solid var(--mantine-color-default-border)',
      }}
      data-tour="graph-node-slots"
    >
      <SlotColumn slots={inputs} side="input" />
      <SlotColumn slots={outputs} side="output" />
    </Box>
  );
}

function SlotColumn({
  slots,
  side,
}: {
  slots: NamedVariable[];
  side: 'input' | 'output';
}) {
  const isInput = side === 'input';
  // An unnamed slot's name, its side's
  const sideName = isInput ? t('input') : t('output');
  return (
    <Box
      miw={0}
      style={{ flex: '1 1 0', textAlign: isInput ? 'left' : 'right' }}
    >
      {slots.map((slot) => (
        <Text
          key={slot.name}
          size="xs"
          h={SLOT_ROW}
          lh={`${SLOT_ROW}px`}
          truncate="end"
          title={t('{name}: {container} of {type}', { name: slot.name || sideName, container: slot.container, type: slot.type })}
          c={slot.name ? undefined : 'dimmed'}
        >
          {(slot.name || sideName) +
            (isInput && slot.defaultValue == undefined ? '*' : '')}
        </Text>
      ))}
    </Box>
  );
}

/** The full view's handles, at the box's edges, level with their slots' rows */
export function slotHandles(
  { inputs, outputs }: { inputs: NamedVariable[]; outputs: NamedVariable[] },
  handle: (place: HandlePlace) => ReactNode
): ReactNode {
  return (
    <>
      {/* At the box's edges, level with their rows */}
      {inputs.map((slot, index) => (
        <Fragment key={`in-${slot.name}`}>
          {handle({
            type: 'target',
            slot: slot.name,
            top: slotRowMiddle(index),
          })}
        </Fragment>
      ))}
      {outputs.map((slot, index) => (
        <Fragment key={`out-${slot.name}`}>
          {handle({
            type: 'source',
            slot: slot.name,
            top: slotRowMiddle(index),
          })}
        </Fragment>
      ))}
    </>
  );
}
