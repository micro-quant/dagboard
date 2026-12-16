// A brick's code in its run details: read-only, in the code editor's own view, with what opens it
// in the code editor. The view loads Monaco itself, when a brick's details first show.
import { Box, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import useFunctionInfo from '../../../../functions/hooks/useFunctionInfo.ts';
import { useOpenBrickCode } from '../../../hooks/useBrickCode.ts';
import CodeView from './CodeView.tsx';
import { Section } from './Section.tsx';

/** The code's lines that show before it scrolls, so a long brick leaves room for its run */
const SHOWN_LINES = 16;

export function BrickCode({
  node,
  nodeId,
}: {
  node: Extract<NodeType, { type: 'function' }>;
  nodeId: number;
}) {
  // ** global state ** //
  const { data: info, isError } = useFunctionInfo(node.functionId);
  const openBrickCode = useOpenBrickCode();

  // ** local vars ** //
  const code = info?.code ?? '';
  const lines = Math.min(Math.max(code.split('\n').length, 4), SHOWN_LINES);

  return (
    <Section
      title={t('Code')}
      description={t('What this brick runs. The code editor changes it, and runs it on its own.')}
      action={
        <CustomButton
          variant="light"
          size="xs"
          leftSection={<CustomIcon icon="tabler:code" size="sm" />}
          // A brick's own page opens in a new tab, so the dagboard stays in this one
          rightSection={<CustomIcon icon="tabler:external-link" size="xs" />}
          onClick={() => openBrickCode(node, nodeId)}
          style={{ flexShrink: 0 }}
          data-testid="inspect-open-code"
        >
          {t('Open in the code editor')}
        </CustomButton>
      }
    >
      {isError ? (
        <Text size="sm" c="dimmed">
          {t("Its code isn't available here.")}
        </Text>
      ) : (
        <Box
          data-testid="inspect-brick-code"
          // In lines of the editor's, at the panel's text size
          h={`calc(${lines} * 1.3125rem + 1rem)`}
          style={{
            border: '1px solid var(--mantine-color-default-border)',
            borderRadius: 'var(--mantine-radius-sm)',
            overflow: 'hidden',
          }}
        >
          <CodeView
            code={code}
            runtime={info?.metadata?.runtimeEnvId}
            isLoading={info === undefined}
          />
        </Box>
      )}
    </Section>
  );
}
