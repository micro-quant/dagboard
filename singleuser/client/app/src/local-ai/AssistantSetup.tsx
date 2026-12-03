// What the assistant's panel shows in place of its input until an AI is set up: the Set up AI card,
// or, while a local AI app is connected, a card that says so in its place. The app and the
// assistant are two ways in: the app uses this workspace through dagboard.ai's MCP server, with its
// own AI, and the assistant answers only with the AI set up in dagboard.ai. So while the app is
// connected, the panel leads with it, and setting up AI for the assistant stays one click away.
import { Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { AiSetupCard } from '@microquant/app-shell/link-ai/AiSetup.tsx';
import { openAiSettings } from '@microquant/app-shell/link-ai/settings-part.ts';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useAiAppConnected } from './started.ts';

function AiAppConnectedCard() {
  return (
    <Paper
      radius={12}
      px={14}
      py={12}
      bg="var(--app-tint)"
      style={{ border: '1px solid var(--app-tint-border)' }}
      data-testid="ai-app-connected-card"
    >
      <Stack gap="sm">
        <Group gap={8} wrap="nowrap">
          <ThemeIcon size={28} radius={8} variant="light" aria-hidden>
            <CustomIconWrapper icon="tabler:plug-connected" size="sm" />
          </ThemeIcon>
          <Title order={3} fz={15} fw={650}>
            {t('AI app connected')}
          </Title>
        </Group>
        <Text size="sm" lh={1.5}>
          {t('Ask your AI app: it works on this workspace, and changes wait for your confirmation here.')}
        </Text>
        <Text size="sm" c="dimmed" lh={1.5}>
          {t('This assistant answers with AI set up in dagboard.ai.')}
        </Text>
        <Button radius={10} variant="default" onClick={openAiSettings}>
          {t('Set up AI here too')}
        </Button>
      </Stack>
    </Paper>
  );
}

export function AssistantSetup() {
  return useAiAppConnected() ? <AiAppConnectedCard /> : <AiSetupCard />;
}
