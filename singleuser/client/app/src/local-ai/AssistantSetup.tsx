// What the assistant's panel shows in place of its input until an AI is set up: the Set up AI card,
// and above it, while a local AI app is connected, that the app is asked in that app. The app and
// the assistant are two ways in: the app uses this workspace through dagboard.ai's MCP server, with
// its own AI, and the assistant answers only with the AI set up in dagboard.ai, so it stays closed
// until then.
import { Stack, Text } from '@mantine/core';
import { AiSetupCard } from '@microquant/app-shell/link-ai/AiSetup.tsx';
import { t } from '@microquant/model/core/i18n/locale';
import { useAiAppConnected } from './started.ts';

export function AssistantSetup() {
  const connected = useAiAppConnected();
  return (
    <Stack gap="sm">
      {connected && (
        <Text size="sm" c="dimmed" lh={1.5} data-testid="ai-app-connected-note">
          {t('Your AI app is connected: ask it there, and it works on this workspace. To ask here too, set up AI.')}
        </Text>
      )}
      <AiSetupCard />
    </Stack>
  );
}
