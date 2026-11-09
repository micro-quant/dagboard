import { Group, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';

import {
  useDagboardContext,
  type Inspected,
} from '../../../providers/DagboardProvider/DagboardProvider.tsx';
import { DeleteWire } from './DeleteWire.tsx';
import { nodeName } from './node-name.ts';

const KINDS: Record<NodeType['type'], () => string> = {
  function: () => 'Logic Brick',
  inpWidget: () => t('Input'),
  vizWidget: () => t('Chart'),
};

/**
 * The name in the drawer's title, styled as a level-4 heading. The drawer wraps its title in a
 * heading of its own, so the name is plain text there: one heading names the panel.
 */
function TitleName({ children }: { children: string }) {
  return (
    <Text
      span
      display="block"
      ff="heading"
      fz="h4"
      fw="var(--mantine-h4-font-weight)"
      lh="h4"
      style={{ wordBreak: 'break-word' }}
      data-tour="inspect-title"
    >
      {children}
    </Text>
  );
}

/** The drawer's title: a box's name and kind, or a wire's two boxes with its Delete */
export function InspectedTitle({ inspected }: { inspected: Inspected }) {
  // ** global state ** //
  const nodesById = useDagboardContext((s) => s.nodesById);

  if ('nodeId' in inspected) {
    const node = nodesById[inspected.nodeId];
    return (
      <Stack gap={0}>
        <TitleName>{nodeName(node, inspected.nodeId)}</TitleName>
        {node && (
          <Text size="xs" c="dimmed">
            {KINDS[node.type]()}
          </Text>
        )}
      </Stack>
    );
  }
  const { sourceNodeId, targetNodeId } = inspected;
  return (
    <Group justify="space-between" wrap="nowrap" align="flex-start" gap="sm">
      <Stack gap={0} miw={0}>
        <TitleName>
          {`${nodeName(nodesById[sourceNodeId], sourceNodeId)} → ${nodeName(nodesById[targetNodeId], targetNodeId)}`}
        </TitleName>
        <Text size="xs" c="dimmed">
          {t('Wire')}
        </Text>
      </Stack>
      <DeleteWire inspected={inspected} />
    </Group>
  );
}
