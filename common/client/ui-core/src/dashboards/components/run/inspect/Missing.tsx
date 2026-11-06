import { Button, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import type { NodeRunState } from '../../../providers/DagboardProvider/utils/runProgress.ts';
import { useReadOutputs } from './useReadOutputs.ts';

/** A node's outputs that its run didn't return, as a run's `output_nodes` can leave out */
export function Missing({
  nodeId,
  state,
}: {
  nodeId: number;
  state: NodeRunState | undefined;
}) {
  const { reading, stillMissing, read } = useReadOutputs(nodeId);

  if (state === 'queued' || state === 'running') {
    return (
      <Text size="sm" c="dimmed">
        {t('They come once it’s done.')}
      </Text>
    );
  }
  return (
    <Stack gap={6} align="flex-start" data-tour="inspect-missing">
      <Text size="sm" c="dimmed">
        {stillMissing
          ? t('None yet: they come with the dagboard’s next run.')
          : t('This run didn’t return them.')}
      </Text>
      {!stillMissing && (
        <Button
          size="compact-sm"
          variant="light"
          loading={reading}
          onClick={read}
          data-tour="inspect-run-with-outputs"
        >
          {t('Run with this node’s outputs')}
        </Button>
      )}
    </Stack>
  );
}
